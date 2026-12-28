import type { Definition, FootnoteDefinition, List, Nodes, PhrasingContent, Root, RootContent, Table } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toString } from "mdast-util-to-string";
import { gfm } from "micromark-extension-gfm";
import { cleanText, safeHref, splitCitations, type Reference } from "./text";

/**
 * Turns Markdown into a small document model that the Word, PDF and web page writers share. Everything unsafe is
 * settled here once: raw HTML becomes plain text, only http, https and mailto links survive, and pictures become
 * links because generated files never load anything from the internet.
 */

export interface Run {
  /** "\n" is a forced line break. */
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Always a safe address. */
  href?: string;
  /** Number of an entry in the "Sources" section. */
  citation?: number;
  /** Number of an entry in the "Notes" section. */
  note?: number;
}

export type Align = "left" | "right" | "center";

export type Block =
  | { type: "heading"; level: number; runs: Run[] }
  | { type: "paragraph"; runs: Run[] }
  | { type: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "code"; text: string; language: string }
  | { type: "table"; align: Align[]; header: Run[][]; rows: Run[][][] }
  | { type: "rule" };

export interface ListItem {
  /** Null for ordinary items, otherwise the state of the checkbox. */
  checked: boolean | null;
  blocks: Block[];
}

export interface MarkdownDocument {
  blocks: Block[];
  /** Footnotes, numbered from 1. */
  notes: Block[][];
}

type Style = Omit<Run, "text">;

interface Context {
  known: ReadonlySet<number>;
  definitions: Map<string, Definition>;
  footnotes: Map<string, FootnoteDefinition>;
  /** Footnote identifiers in the order the text mentions them. */
  mentioned: string[];
}

/** Lists and quotes nested deeper than this are flattened, so hostile input cannot exhaust the stack. */
const MAX_DEPTH = 8;

export function parseMarkdown(source: string): Root {
  return fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

export function readMarkdown(source: string, known: ReadonlySet<number> = new Set()): MarkdownDocument {
  const root = parseTolerantly(cleanText(source));
  const context: Context = { known, definitions: new Map(), footnotes: new Map(), mentioned: [] };
  for (const node of root.children) {
    if (node.type === "definition") context.definitions.set(node.identifier, node);
    if (node.type === "footnoteDefinition") context.footnotes.set(node.identifier, node);
  }
  const blocks = normalizeHeadings(toBlocks(root.children, context, 0));
  // Notes can mention other notes, so the list may grow while it is being read.
  const notes: Block[][] = [];
  for (let index = 0; index < context.mentioned.length; index += 1) {
    notes.push(toBlocks(context.footnotes.get(context.mentioned[index]!)?.children ?? [], context, 1));
  }
  return { blocks, notes };
}

/** Markdown inside a single line of text, such as a slide bullet. */
export function readInline(source: string, known: ReadonlySet<number> = new Set()): Run[] {
  const text = cleanText(source).replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/, "").replace(/\s*\n\s*/g, " ").trim();
  const [first, ...others] = readMarkdown(text, known).blocks;
  if (first && "runs" in first && !others.length) return first.runs;
  return text ? [{ text }] : [];
}

/** The parser recurses into nested containers, so absurd nesting can overflow the stack. Fall back to plain text. */
function parseTolerantly(source: string): Root {
  try {
    return parseMarkdown(source);
  } catch {
    const paragraphs = source.split(/\n{2,}/).filter((text) => text.trim());
    return { type: "root", children: paragraphs.map((value) => ({ type: "paragraph", children: [{ type: "text", value }] })) };
  }
}

/* ------------------------------------------------------------------ blocks */

function toBlocks(nodes: RootContent[], context: Context, depth: number): Block[] {
  return nodes.flatMap((node) => toBlock(node, context, depth));
}

function toBlock(node: RootContent, context: Context, depth: number): Block[] {
  switch (node.type) {
    case "heading":
      return withText({ type: "heading", level: node.depth, runs: toRuns(node.children, context) });
    case "paragraph":
      return withText({ type: "paragraph", runs: toRuns(node.children, context) });
    case "blockquote":
      if (depth >= MAX_DEPTH) return flattened(node);
      return [{ type: "quote", blocks: toBlocks(node.children, context, depth + 1) }];
    case "list":
      return depth >= MAX_DEPTH ? flattened(node) : [toList(node, context, depth)];
    case "code":
      return [{ type: "code", text: node.value.replaceAll("\t", "    "), language: node.lang ?? "" }];
    case "table":
      return [toTable(node, context)];
    case "thematicBreak":
      return [{ type: "rule" }];
    case "html":
      return plainHtml(node.value).split(/\n{2,}/).flatMap((text) => withText({ type: "paragraph", runs: [{ text: text.trim() }] }));
    default:
      return [];
  }
}

const withText = (block: Block & { runs: Run[] }): Block[] => (runsText(block.runs).trim() ? [block] : []);

/** Collects the text of a subtree without recursion, however deep it is. */
function flattened(node: Nodes): Block[] {
  const parts: string[] = [];
  const pending: Nodes[] = [node];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if ("value" in next) parts.push(next.value);
    if ("children" in next) for (const child of next.children.toReversed()) pending.push(child);
  }
  return withText({ type: "paragraph", runs: [{ text: parts.join(" ") }] });
}

function toList(node: List, context: Context, depth: number): Block {
  const items = node.children.map((item) => ({ checked: item.checked ?? null, blocks: toBlocks(item.children, context, depth + 1) }));
  return { type: "list", ordered: node.ordered ?? false, start: node.start ?? 1, items };
}

function toTable(node: Table, context: Context): Block {
  const grid = node.children.map((row) => row.children.map((cell) => toRuns(cell.children, context)));
  const width = Math.max(1, ...grid.map((row) => row.length));
  const [header = [], ...rows] = grid.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? []));
  const align = header.map((_, column) => node.align?.[column] ?? (isNumericColumn(rows, column) ? "right" : "left"));
  return { type: "table", align, header, rows };
}

const NUMERIC = /^[-+(~≈]?\s*(?:[₹$€£¥]|rs\.?|inr|usd)?\s*[-+]?\d[\d,.]*\s*(?:%|x|k|m|bn|cr|crore|lakh|करोड़|लाख)?\)?$/i;

/** Columns of figures read best aligned to the right, even when the Markdown does not say so. */
export function isNumericColumn(rows: Run[][][], column: number): boolean {
  const values = rows.map((row) => runsText(row[column] ?? []).trim()).filter((text) => text && !/^(-|–|—|n\/a|na)$/i.test(text));
  return values.length > 0 && values.every((text) => NUMERIC.test(text));
}

/** Sections start at level 1 whatever the author used, because the document title sits above them. */
function normalizeHeadings(blocks: Block[]): Block[] {
  const levels = blocks.flatMap((block) => (block.type === "heading" ? [block.level] : []));
  const shift = Math.min(...levels) - 1;
  return shift > 0 && levels.length ? blocks.map((block) => (block.type === "heading" ? { ...block, level: block.level - shift } : block)) : blocks;
}

/* ------------------------------------------------------------- inline text */

export const runsText = (runs: Run[]): string => runs.map((run) => run.text).join("");

function toRuns(nodes: PhrasingContent[], context: Context, style: Style = {}): Run[] {
  return nodes.flatMap((node) => toRun(node, context, style));
}

function toRun(node: PhrasingContent, context: Context, style: Style): Run[] {
  switch (node.type) {
    case "text":
      return citedText(node.value.replace(/[ \t\n]+/g, " ").replace(/ (?=[।॥])/g, "\u00a0"), context, style);
    case "inlineCode":
      return [{ ...style, code: true, text: node.value.replace(/\s*\n\s*/g, " ") }];
    case "strong":
      return toRuns(node.children, context, { ...style, bold: true });
    case "emphasis":
      return toRuns(node.children, context, { ...style, italic: true });
    case "delete":
      return toRuns(node.children, context, { ...style, strike: true });
    case "break":
      return [{ ...style, text: "\n" }];
    case "link":
      return linked(node.children, node.url, context, style);
    case "linkReference":
      return referenced(node, context, style);
    case "image":
      return [picture(node.alt, node.url, style)];
    case "imageReference":
      return [picture(node.alt, context.definitions.get(node.identifier)?.url, style)];
    case "footnoteReference":
      return [footnote(node.identifier, context, style)];
    case "html": {
      const text = plainHtml(node.value);
      return text ? [{ ...style, text }] : [];
    }
    default:
      return [];
  }
}

function citedText(text: string, context: Context, style: Style): Run[] {
  if (style.href) return [{ ...style, text }];
  return splitCitations(text, context.known).map((part, index, parts) => {
    if (typeof part === "number") return { ...style, citation: part, text: `[${part}]` };
    // A citation belongs to the word before it and must not start a line on its own.
    return { ...style, text: typeof parts[index + 1] === "number" ? part.replace(/ $/, "\u00a0") : part };
  });
}

function linked(children: PhrasingContent[], url: string, context: Context, style: Style): Run[] {
  const href = safeHref(url);
  const runs = toRuns(children, context, href ? { ...style, href } : style);
  return href && !runsText(runs).trim() ? [{ ...style, href, text: href }] : runs;
}

/** "[1]" is a link when the author also wrote "[1]: https://…", but the document's own sources come first. */
function referenced(node: Extract<PhrasingContent, { type: "linkReference" }>, context: Context, style: Style): Run[] {
  const label = toString(node);
  const url = context.definitions.get(node.identifier)?.url ?? "";
  if (!/^\^?\d{1,4}$/.test(label)) return linked(node.children, url, context, style);
  if (context.known.has(Number(label.replace("^", "")))) return citedText(`[${label}]`, context, style);
  const href = safeHref(url);
  return [{ ...style, text: `[${label}]`, ...(href && { href }) }];
}

function picture(alt: string | null | undefined, url: string | undefined, style: Style): Run {
  const href = safeHref(url) ?? undefined;
  return { ...style, italic: true, text: alt?.trim() ? `[Image: ${alt.trim()}]` : "[Image]", ...(href && { href }) };
}

function footnote(identifier: string, context: Context, style: Style): Run {
  if (!context.mentioned.includes(identifier)) context.mentioned.push(identifier);
  const note = context.mentioned.indexOf(identifier) + 1;
  return { ...style, note, text: String(note) };
}

/* ---------------------------------------------------------------- raw HTML */

const LINE_TAG = /^(br|p|div|li|ul|ol|tr|table|hr|h[1-6]|blockquote|details|summary|section|article|center|pre)$/i;
const QUIET_TAG = /^(a|abbr|b|big|cite|code|del|em|font|i|ins|kbd|mark|q|s|samp|small|span|strike|strong|sub|sup|tbody|td|th|thead|u|var|wbr)$/i;

/**
 * Formatting tags are dropped and their text kept. Anything else, from "Array<string>" to a script, is returned
 * as it was typed. Either way the result is only ever used as plain text.
 */
export function plainHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<\/?([a-z][a-z0-9]*)(?:\s[^<>]*)?\/?>/gi, (tag, name: string) => (LINE_TAG.test(name) ? "\n" : QUIET_TAG.test(name) ? "" : tag));
}

/* ----------------------------------------------------- fitting the document */

const normalized = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** Models like to repeat the title as the first heading. The title block already shows it. */
export function dropRepeatedTitle(blocks: Block[], title: string): Block[] {
  const [first, ...rest] = blocks;
  if (first?.type !== "heading" || normalized(runsText(first.runs)) !== normalized(title)) return blocks;
  return normalizeHeadings(rest);
}

const SOURCES_HEADING = /^(sources?|references?|citations?|bibliography|स्रोत|संदर्भ|सन्दर्भ)$/;

/**
 * Drops a hand-written source list at the end when every entry is already in the real "Sources" section.
 * A list that mentions anything else is kept, so nothing gets lost.
 */
export function dropRepeatedSources(blocks: Block[], references: Reference[]): Block[] {
  const start = blocks.findLastIndex((block) => block.type === "heading");
  const heading = blocks[start];
  if (!references.length || heading?.type !== "heading" || !SOURCES_HEADING.test(normalized(runsText(heading.runs)))) return blocks;
  const entries = blocks.slice(start + 1).flatMap(entriesOf);
  return entries.every((runs) => runs && references.some((reference) => mentions(runs, reference))) ? blocks.slice(0, start) : blocks;
}

function entriesOf(block: Block): Array<Run[] | null> {
  if (block.type === "paragraph") return [block.runs];
  if (block.type === "list") return block.items.flatMap((item) => item.blocks.flatMap(entriesOf));
  return [null];
}

function mentions(runs: Run[], reference: Reference): boolean {
  const text = runsText(runs);
  if (reference.href && runs.some((run) => run.href === reference.href || text.includes(reference.href!))) return true;
  return normalized(text).includes(normalized(reference.title)) && normalized(reference.title) !== "";
}
