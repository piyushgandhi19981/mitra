import { AppError } from "../../errors";
import type { CellValue, ColumnKind } from "./types";

/**
 * A small formula language for computed columns: numbers, text, {Column} references, the operators
 * + - * / ^ % & = <> < > <= >= and the functions listed below. Nothing else gets through, so a formula from a
 * model or a document can never fetch a web address, start a program or read another file.
 *
 * Results follow Excel's rules, because they are saved next to the formula for programs that cannot calculate.
 */

export class FormulaError {
  constructor(readonly code: "#DIV/0!" | "#VALUE!" | "#NUM!") {}
}

/** Dates take part as Excel serial numbers. */
export type FormulaValue = CellValue | FormulaError;

export interface FormulaScope {
  /** The value of a column in the current row. */
  cell(header: string): FormulaValue;
  /** Every value of a column, for formulas such as {Amount}/SUM({Amount}). */
  column(header: string): readonly FormulaValue[];
}

export interface Formula {
  /** Headers the formula refers to. */
  headers: string[];
  toExcel(reference: (header: string, wholeColumn: boolean) => string): string;
  /** Totals of whole columns are worked out once and reused, so use one Formula per table. */
  evaluate(scope: FormulaScope): FormulaValue;
  /** What the result measures: a price times a quantity is money, one date minus another is a number of days. */
  resultKind(kindOf: (header: string) => ColumnKind): ColumnKind;
}

type Node =
  | { kind: "literal"; value: number | string | boolean }
  | { kind: "cell"; header: string }
  | { kind: "column"; header: string }
  | { kind: "prefix"; operator: string; operand: Node }
  | { kind: "percent"; operand: Node }
  | { kind: "binary"; operator: string; left: Node; right: Node }
  | { kind: "group"; inner: Node }
  | { kind: "call"; name: string; args: Node[] };

const invalid = (source: string, reason: string) =>
  new AppError("invalid_formula", `The formula "${source.slice(0, 200)}" cannot be used: ${reason}`, 422);

export function parseFormula(source: string): Formula {
  const tree = new FormulaParser(source).parse();
  const headers = new Set<string>();
  collectHeaders(tree, headers);
  const totals: Totals = new Map();
  return {
    headers: [...headers],
    toExcel: (reference) => print(tree, reference),
    evaluate: (scope) => attempt(() => evaluate(tree, { ...scope, totals })),
    resultKind: (kindOf) => resultKind(tree, kindOf),
  };
}

function attempt(calculate: () => CellValue): FormulaValue {
  try {
    return calculate();
  } catch (error) {
    if (error instanceof FormulaError) return error;
    throw error;
  }
}

/* ----------------------------------------------------------------- parsing */

const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|"((?:[^"]|"")*)"|\{([^{}]+)\}|([A-Za-z][A-Za-z0-9_.]*)|(<>|<=|>=|[-+*/^%&=<>(),]))/y;
/** From loosest to tightest. Excel reads operators of the same level from left to right, even "^". */
const LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];
const MAX_DEPTH = 60;

type Token = { type: "number" | "text" | "header" | "name" | "symbol"; value: string };

class FormulaParser {
  private readonly tokens: Token[];
  private position = 0;
  private depth = 0;

  constructor(private readonly source: string) {
    if (source.length > 1_000) throw invalid(source, "it is too long.");
    this.tokens = this.tokenize(source.trim().replace(/^=/, "").replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-"));
  }

  parse(): Node {
    const tree = this.expression(0);
    const extra = this.tokens[this.position];
    if (extra) throw this.fail(extra);
    return tree;
  }

  private tokenize(text: string): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    while (index < text.trimEnd().length) {
      TOKEN.lastIndex = index;
      const match = TOKEN.exec(text);
      if (!match) throw invalid(this.source, `"${text.slice(index).trim().slice(0, 12)}" is not allowed. Use {Column}, numbers, + - * / ( ) and the functions ${ALLOWED}.`);
      const [, number, quoted, header, name, symbol] = match;
      if (number !== undefined) tokens.push({ type: "number", value: number });
      else if (quoted !== undefined) tokens.push({ type: "text", value: quoted.replaceAll('""', '"') });
      else if (header !== undefined) tokens.push({ type: "header", value: header.trim() });
      else if (name !== undefined) tokens.push({ type: "name", value: name.toUpperCase() });
      else tokens.push({ type: "symbol", value: symbol! });
      index = TOKEN.lastIndex;
    }
    return tokens;
  }

  private expression(level: number): Node {
    const operators = LEVELS[level];
    if (!operators) return this.prefix();
    let left = this.expression(level + 1);
    for (let operator = this.take(operators); operator; operator = this.take(operators)) {
      left = { kind: "binary", operator, left, right: this.expression(level + 1) };
    }
    return left;
  }

  /** In Excel a leading minus binds tighter than "^", so -2^2 is 4. */
  private prefix(): Node {
    if ((this.depth += 1) > MAX_DEPTH) throw invalid(this.source, "it is nested too deeply.");
    const operator = this.take(["-", "+"]);
    let node: Node = operator ? { kind: "prefix", operator, operand: this.prefix() } : this.primary();
    while (this.take(["%"])) node = { kind: "percent", operand: node };
    this.depth -= 1;
    return node;
  }

  private primary(): Node {
    const token = this.tokens[this.position];
    this.position += 1;
    if (token?.type === "number") return { kind: "literal", value: Number(token.value) };
    if (token?.type === "text") return { kind: "literal", value: token.value };
    if (token?.type === "header") return { kind: "cell", header: token.value };
    if (token?.type === "name") return this.named(token);
    if (token?.value !== "(") throw this.fail(token);
    const inner = this.expression(0);
    this.expect(")");
    return { kind: "group", inner };
  }

  private named(token: Token): Node {
    if (token.value === "TRUE" || token.value === "FALSE") return { kind: "literal", value: token.value === "TRUE" };
    const rule = FUNCTIONS[token.value];
    if (!rule) throw invalid(this.source, `"${token.value}" is not allowed. Refer to columns as {Column name}. Available functions: ${ALLOWED}.`);
    this.expect("(");
    const args: Node[] = [];
    if (!this.take([")"])) {
      do args.push(this.expression(0));
      while (this.take([","]));
      this.expect(")");
    }
    if (args.length < rule.min || args.length > rule.max) throw invalid(this.source, `${token.value} has the wrong number of arguments.`);
    const [only] = args;
    // The total of a single cell means nothing, so SUM({Amount}) is read as the total of the whole column.
    if (rule.aggregate && args.length === 1 && only?.kind === "cell") args[0] = { kind: "column", header: only.header };
    return { kind: "call", name: token.value, args };
  }

  private take(symbols: string[]): string | null {
    const token = this.tokens[this.position];
    if (token?.type !== "symbol" || !symbols.includes(token.value)) return null;
    this.position += 1;
    return token.value;
  }

  private expect(symbol: string): void {
    if (!this.take([symbol])) throw this.fail(this.tokens[this.position]);
  }

  private fail(token: Token | undefined): AppError {
    return invalid(this.source, token ? `"${token.value}" is not expected there.` : "it is incomplete.");
  }
}

function childrenOf(node: Node): Node[] {
  switch (node.kind) {
    case "prefix":
    case "percent":
      return [node.operand];
    case "binary":
      return [node.left, node.right];
    case "group":
      return [node.inner];
    case "call":
      return node.args;
    default:
      return [];
  }
}

function collectHeaders(node: Node, headers: Set<string>): void {
  if (node.kind === "cell" || node.kind === "column") headers.add(node.header);
  for (const child of childrenOf(node)) collectHeaders(child, headers);
}

function print(node: Node, reference: (header: string, wholeColumn: boolean) => string): string {
  switch (node.kind) {
    case "literal":
      return typeof node.value === "string" ? `"${node.value.replaceAll('"', '""')}"` : String(node.value).toUpperCase();
    case "cell":
      return reference(node.header, false);
    case "column":
      return reference(node.header, true);
    case "prefix":
      return node.operator + print(node.operand, reference);
    case "percent":
      return `${print(node.operand, reference)}%`;
    case "binary":
      return print(node.left, reference) + node.operator + print(node.right, reference);
    case "group":
      return `(${print(node.inner, reference)})`;
    case "call":
      return `${node.name}(${node.args.map((arg) => print(arg, reference)).join(",")})`;
  }
}

function resultKind(node: Node, kindOf: (header: string) => ColumnKind): ColumnKind {
  const kinds = childrenOf(node).map((child) => resultKind(child, kindOf));
  const [first = "number", second = "number"] = kinds;
  switch (node.kind) {
    case "literal":
      return typeof node.value === "number" ? "number" : "text";
    case "cell":
    case "column":
      return kindOf(node.header);
    case "prefix":
    case "group":
      return first;
    case "percent":
      return "number";
    case "binary":
      return combinedKind(node.operator, first, second);
    case "call":
      if (node.name === "IF") return second;
      return FUNCTIONS[node.name]!.keepsKind ? first : "number";
  }
}

function combinedKind(operator: string, left: ColumnKind, right: ColumnKind): ColumnKind {
  if (LEVELS[0]!.includes(operator) || operator === "&") return "text";
  if (left === "date" || right === "date") return left === right || !"+-".includes(operator) ? "number" : "date";
  if (operator === "/" && right === "currency") return "number";
  if (left === "currency" || right === "currency") return "currency";
  return left === "percent" && right === "percent" && "+-".includes(operator) ? "percent" : "number";
}

/* -------------------------------------------------------------- evaluation */

type Totals = Map<Node, FormulaValue>;
type Scope = FormulaScope & { totals: Totals };

function evaluate(node: Node, scope: Scope): CellValue {
  switch (node.kind) {
    case "literal":
      return node.value;
    case "cell":
      return unwrap(scope.cell(node.header));
    case "column":
      throw new FormulaError("#VALUE!");
    case "group":
      return evaluate(node.inner, scope);
    case "prefix": {
      const value = evaluate(node.operand, scope);
      return node.operator === "-" ? -toNumber(value) : value;
    }
    case "percent":
      return toNumber(evaluate(node.operand, scope)) / 100;
    case "binary":
      return binary(node.operator, evaluate(node.left, scope), evaluate(node.right, scope));
    case "call":
      return node.args.every((arg) => arg.kind === "column") ? unwrap(total(node, scope)) : call(node, scope);
  }
}

type Call = Extract<Node, { kind: "call" }>;

function call(node: Call, scope: Scope): CellValue {
  const result = FUNCTIONS[node.name]!.run(node.args, scope);
  return typeof result === "number" ? finite(result) : result;
}

function total(node: Call, scope: Scope): FormulaValue {
  const known = scope.totals.get(node);
  if (known !== undefined) return known;
  const result = attempt(() => call(node, scope));
  scope.totals.set(node, result);
  return result;
}

function unwrap(value: FormulaValue): CellValue {
  if (value instanceof FormulaError) throw value;
  return value;
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new FormulaError("#NUM!");
  return value;
}

function toNumber(value: CellValue): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null) return 0;
  if (/^\s*[-+]?\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  throw new FormulaError("#VALUE!");
}

function toBoolean(value: CellValue): boolean {
  if (typeof value === "string") {
    if (/^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
    throw new FormulaError("#VALUE!");
  }
  return toNumber(value) !== 0;
}

const toText = (value: CellValue): string => {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return typeof value === "number" ? String(Number(value.toPrecision(15))) : (value ?? "");
};

function binary(operator: string, left: CellValue, right: CellValue): CellValue {
  if (operator === "&") return toText(left) + toText(right);
  if (LEVELS[0]!.includes(operator)) return holds(operator, compare(left, right));
  const [a, b] = [toNumber(left), toNumber(right)];
  if (operator === "/" && b === 0) throw new FormulaError("#DIV/0!");
  if (operator === "^") return power(a, b);
  return finite(operator === "+" ? a + b : operator === "-" ? a - b : operator === "*" ? a * b : a / b);
}

function power(base: number, exponent: number): number {
  if (base === 0 && exponent === 0) throw new FormulaError("#NUM!");
  if (base === 0 && exponent < 0) throw new FormulaError("#DIV/0!");
  return finite(base ** exponent);
}

function holds(operator: string, order: number): boolean {
  if (operator === "=") return order === 0;
  if (operator === "<>") return order !== 0;
  if (operator === "<") return order < 0;
  if (operator === ">") return order > 0;
  return operator === "<=" ? order <= 0 : order >= 0;
}

/** Excel sorts numbers before text and text before TRUE/FALSE. An empty cell matches the other side's type. */
function compare(left: CellValue, right: CellValue): number {
  const blank = (other: CellValue): CellValue => (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const a = left ?? blank(right);
  const b = right ?? blank(left);
  const rank = (value: CellValue) => (typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === "string") return a.toLowerCase().localeCompare(String(b).toLowerCase());
  return Number(a) - Number(b);
}

/* --------------------------------------------------------------- functions */

interface FunctionRule {
  min: number;
  max: number;
  /** Works on a list of values, so a single {Column} means the whole column. */
  aggregate?: boolean;
  /** The result measures the same thing as the first argument: rounding money gives money. */
  keepsKind?: boolean;
  run(args: Node[], scope: Scope): CellValue;
}

const numeric = (min: number, max: number, run: (...values: number[]) => number, keepsKind = false): FunctionRule => ({
  min,
  max,
  keepsKind,
  run: (args, scope) => run(...args.map((arg) => toNumber(evaluate(arg, scope)))),
});

const aggregate = (run: (values: number[]) => number, keepsKind = true): FunctionRule => ({
  min: 1,
  max: 30,
  aggregate: true,
  keepsKind,
  run: (args, scope) => run(args.flatMap((arg) => listNumbers(arg, scope))),
});

/** Like Excel, lists skip empty cells and text in cells but not text typed into the formula. */
function listNumbers(node: Node, scope: Scope): number[] {
  if (node.kind !== "cell" && node.kind !== "column") return [toNumber(evaluate(node, scope))];
  const values = node.kind === "cell" ? [scope.cell(node.header)] : scope.column(node.header);
  return values.map(unwrap).filter((value) => typeof value === "number");
}

const sum = (values: number[]): number => values.reduce((result, value) => result + value, 0);

export type AggregateName = "SUM" | "AVERAGE" | "MIN" | "MAX" | "COUNT";

const AGGREGATES: Record<AggregateName, (values: number[]) => number> = {
  SUM: sum,
  AVERAGE: (values) => divide(sum(values), values.length),
  MIN: (values) => values.reduce((least, value) => Math.min(least, value), values[0] ?? 0),
  MAX: (values) => values.reduce((most, value) => Math.max(most, value), values[0] ?? 0),
  COUNT: (values) => values.length,
};

/** What Excel would show for e.g. =AVERAGE(C4:C20). */
export const summarize = (name: AggregateName, values: readonly FormulaValue[]): FormulaValue =>
  attempt(() => AGGREGATES[name](values.map(unwrap).filter((value) => typeof value === "number")));

/** Rounds halves away from zero on the decimal digits, so 2.675 becomes 2.68 as it does in Excel. */
function roundTo(value: number, digits: number, round: (value: number) => number = Math.round): number {
  const places = Math.trunc(digits);
  const shifted = Number(`${Math.abs(value)}e${places}`);
  const rounded = Number.isNaN(shifted) ? round(Math.abs(value) * 10 ** places) / 10 ** places : Number(`${round(shifted)}e${-places}`);
  return Math.sign(value) * rounded;
}

function divide(value: number, by: number): number {
  if (by === 0) throw new FormulaError("#DIV/0!");
  return value / by;
}

/** Day 0 of Excel's calendar for every date after February 1900. */
export const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const dateOf = (serial: number) => new Date(EXCEL_EPOCH + Math.floor(serial) * 86_400_000);

const FUNCTIONS: Record<string, FunctionRule> = {
  SUM: aggregate(AGGREGATES.SUM),
  AVERAGE: aggregate(AGGREGATES.AVERAGE),
  MIN: aggregate(AGGREGATES.MIN),
  MAX: aggregate(AGGREGATES.MAX),
  COUNT: aggregate(AGGREGATES.COUNT, false),
  ABS: numeric(1, 1, (value) => Math.abs(value!), true),
  ROUND: numeric(2, 2, (value, digits) => roundTo(value!, digits!), true),
  ROUNDUP: numeric(2, 2, (value, digits) => roundTo(value!, digits!, Math.ceil), true),
  ROUNDDOWN: numeric(2, 2, (value, digits) => roundTo(value!, digits!, Math.floor), true),
  INT: numeric(1, 1, (value) => Math.floor(value!), true),
  MOD: numeric(2, 2, (value, by) => value! - by! * Math.floor(divide(value!, by!))),
  POWER: numeric(2, 2, (base, exponent) => power(base!, exponent!)),
  SQRT: numeric(1, 1, (value) => Math.sqrt(value!)),
  YEAR: numeric(1, 1, (serial) => dateOf(serial!).getUTCFullYear()),
  MONTH: numeric(1, 1, (serial) => dateOf(serial!).getUTCMonth() + 1),
  DAY: numeric(1, 1, (serial) => dateOf(serial!).getUTCDate()),
  AND: { min: 1, max: 30, run: (args, scope) => args.map((arg) => toBoolean(evaluate(arg, scope))).every(Boolean) },
  OR: { min: 1, max: 30, run: (args, scope) => args.map((arg) => toBoolean(evaluate(arg, scope))).some(Boolean) },
  NOT: { min: 1, max: 1, run: ([arg], scope) => !toBoolean(evaluate(arg!, scope)) },
  IF: {
    min: 2,
    max: 3,
    run: ([condition, yes, no], scope) => {
      const chosen = toBoolean(evaluate(condition!, scope)) ? yes : no;
      return chosen ? evaluate(chosen, scope) : false;
    },
  },
  IFERROR: {
    min: 2,
    max: 2,
    keepsKind: true,
    run: ([value, fallback], scope) => {
      const result = attempt(() => evaluate(value!, scope));
      return result instanceof FormulaError ? evaluate(fallback!, scope) : result;
    },
  },
};

const ALLOWED = Object.keys(FUNCTIONS).join(", ");
