/**
 * A quick, deterministic look at source code: structure, size and well-known risky patterns with line
 * numbers. It gives the model facts to reason about; it does not try to be a full linter.
 */

export interface CodeSymbol {
  kind: "function" | "class" | "type";
  name: string;
  line: number;
  lines: number;
}

export interface CodeFinding {
  line: number;
  severity: "high" | "medium" | "low";
  message: string;
}

export interface CodeReport {
  language: string;
  lines: number;
  code: number;
  comments: number;
  imports: string[];
  symbols: CodeSymbol[];
  deepestNesting: number;
  findings: CodeFinding[];
}

const EXTENSIONS: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", py: "Python", java: "Java", kt: "Kotlin", go: "Go", rs: "Rust",
  rb: "Ruby", php: "PHP", cs: "C#", c: "C", h: "C", cpp: "C++", cc: "C++", hpp: "C++", swift: "Swift", sh: "Shell", bash: "Shell", sql: "SQL", json: "JSON", html: "HTML", css: "CSS",
};

export function languageOf(source: string, fileName = ""): string {
  const known = EXTENSIONS[fileName.toLowerCase().split(".").pop() ?? ""];
  if (known) return known;
  if (/^\s*[{[]/.test(source) && isJson(source)) return "JSON";
  if (/^\s*(def|from \w[\w.]* import|import \w+$|class \w+.*:$)/m.test(source)) return "Python";
  if (/^\s*package \w+$/m.test(source) && /\bfunc\b/.test(source)) return "Go";
  if (/^\s*(public|private|protected)\s+(static\s+)?(class|interface|void)\b/m.test(source)) return "Java";
  if (/\bfn \w+\s*[(<]/.test(source) && /\blet\b/.test(source)) return "Rust";
  if (/^\s*(select|insert into|update|create table|with)\b/im.test(source) && /\b(from|values|set)\b/i.test(source)) return "SQL";
  if (/\b(interface|type)\s+\w+[\s=<{]|:\s*(string|number|boolean|void)\b/.test(source)) return "TypeScript";
  if (/\b(const|let|var|function|=>)\b|=>/.test(source)) return "JavaScript";
  return "Text";
}

function isJson(source: string): boolean {
  try {
    JSON.parse(source);
    return true;
  } catch {
    return false;
  }
}

const SYMBOLS: Array<[CodeSymbol["kind"], RegExp]> = [
  ["class", /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|abstract\s+|final\s+|sealed\s+|data\s+)*(?:class|struct|trait|impl|object|module)\s+([A-Za-z_]\w*)/],
  ["type", /^\s*(?:export\s+)?(?:public\s+)?(?:interface|type|enum)\s+([A-Za-z_]\w*)/],
  ["function", /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/],
  ["function", /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/],
  ["function", /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*[?!]?)/],
  ["function", /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/],
  ["function", /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/],
  ["function", /^\s*(?:(?:public|private|protected|internal|static|final|override|suspend|async|virtual)\s+)+(?:[\w<>[\],.?]+\s+)?(?:fun\s+)?([A-Za-z_]\w*)\s*\([^;]*$/],
];

interface Check {
  severity: CodeFinding["severity"];
  message: string;
  pattern: RegExp;
  languages?: string[];
}

const JS = ["JavaScript", "TypeScript"];
const CHECKS: Check[] = [
  { severity: "high", message: "A secret seems to be written in the code. Move it to an environment variable and replace it.", pattern: /\b(api[_-]?key|secret|token|passw(or)?d)\b["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i },
  { severity: "high", message: "Runs text as code, which is dangerous with outside input.", pattern: /\b(eval|exec)\s*\(|new Function\s*\(/, languages: [...JS, "Python", "PHP", "Ruby"] },
  { severity: "high", message: "Builds a database query from text. Use parameters to prevent SQL injection.", pattern: /["'`]\s*(select|insert|update|delete)\b[^"'`]*(["']\s*(\+|%|\.format)|\$\{|\{\w+\})/i },
  { severity: "high", message: "Starts a system command. Make sure no outside text reaches it.", pattern: /\b(child_process|os\.system|subprocess\.\w+\([^)]*shell\s*=\s*True|Runtime\.getRuntime\(\)\.exec|shell_exec)\b/ },
  { severity: "high", message: "Security checks for encrypted connections are switched off.", pattern: /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED/ },
  { severity: "high", message: "Loads Python objects from untrusted data, which can run code.", pattern: /\bpickle\.loads?\(|yaml\.load\((?!.*Safe)/, languages: ["Python"] },
  { severity: "medium", message: "Puts raw HTML into the page, a common cause of cross-site scripting.", pattern: /\.innerHTML\s*=|dangerouslySetInnerHTML|document\.write\(|v-html/ },
  { severity: "medium", message: "Uses an outdated hash. MD5 and SHA-1 are not safe for passwords or signatures.", pattern: /\b(md5|sha1)\b\s*\(|createHash\(\s*["'](md5|sha1)["']/i },
  { severity: "medium", message: "Errors are silently ignored here.", pattern: /catch\s*(\([^)]*\))?\s*\{\s*\}|except[^:]*:\s*pass\b/ },
  { severity: "medium", message: "Random numbers from here are predictable. Do not use them for tokens or passwords.", pattern: /\b(token|password|secret|session|otp)\w*\s*=.*\b(Math\.random|random\.(random|randint|choice))/i },
  { severity: "medium", message: "Default list or object is shared between calls. Use None and create it inside.", pattern: /def\s+\w+\([^)]*=\s*(\[\]|\{\})/, languages: ["Python"] },
  { severity: "medium", message: "`await` inside forEach is not waited for. Use for…of or Promise.all.", pattern: /\.forEach\(\s*async\b/, languages: JS },
  { severity: "low", message: "Compares loosely. Use === so types are not converted.", pattern: /[^=!<>]==[^=]|!=[^=]/, languages: JS },
  { severity: "low", message: "Catches every error, which can hide bugs.", pattern: /except\s*:/, languages: ["Python"] },
  { severity: "low", message: "The type `any` switches type checking off here.", pattern: /:\s*any\b|\bas any\b/, languages: ["TypeScript"] },
  { severity: "low", message: "Debug output left in the code.", pattern: /\bconsole\.log\(|\bdebugger\b|\bvar_dump\(|\bpdb\.set_trace\(/ },
  { severity: "low", message: "Open note in the code.", pattern: /\b(TODO|FIXME|HACK|XXX)\b/ },
];

const MAX_FINDINGS = 60;

export function analyzeCode(source: string, fileName = "", chosen = ""): CodeReport {
  const language = chosen || languageOf(source, fileName);
  const lines = source.split(/\r?\n/);
  const symbols: CodeSymbol[] = [];
  const findings: CodeFinding[] = [];
  const imports = new Set<string>();
  let comments = 0;
  let blank = 0;
  let inBlock = false;
  let deepestNesting = 0;
  const unit = indentUnit(lines);

  lines.forEach((line, index) => {
    const text = line.trim();
    if (!text) {
      blank += 1;
      return;
    }
    const isComment = inBlock || /^(\/\/|#(?!include|\[|!)|\*|--\s)/.test(text) || text.startsWith("/*");
    if (text.includes("/*")) inBlock = !text.includes("*/");
    else if (text.includes("*/")) inBlock = false;
    if (isComment) comments += 1;
    else {
      const indent = /^\s*/.exec(line)![0].replaceAll("\t", " ".repeat(unit)).length;
      // Wrapped lines are indented further than any real block, so extreme values are ignored.
      if (indent / unit <= 12) deepestNesting = Math.max(deepestNesting, Math.floor(indent / unit));
      const imported = /^(?:import\b.*?from\s+|import\s+|from\s+|(?:const|let|var)\s+.*?require\()["'(]?([@\w./-]+)/.exec(text)?.[1];
      if (imported) imports.add(imported);
      for (const [kind, pattern] of SYMBOLS) {
        const name = pattern.exec(line)?.[1];
        if (!name || /^(if|for|while|switch|return|catch|else)$/.test(name)) continue;
        symbols.push({ kind, name, line: index + 1, lines: blockLength(lines, index) });
        break;
      }
    }
    for (const check of CHECKS) {
      if (findings.length >= MAX_FINDINGS || (check.languages && !check.languages.includes(language))) continue;
      const wantsComment = check.message.startsWith("Open note");
      if ((!isComment || wantsComment) && check.pattern.test(line)) findings.push({ line: index + 1, severity: check.severity, message: check.message });
    }
  });

  for (const symbol of symbols) {
    if (symbol.kind === "function" && symbol.lines > 80) findings.push({ line: symbol.line, severity: "low", message: `"${symbol.name}" has ${symbol.lines} lines. Splitting it would make it easier to follow.` });
  }
  const order = { high: 0, medium: 1, low: 2 };
  findings.sort((left, right) => order[left.severity] - order[right.severity] || left.line - right.line);
  return { language, lines: lines.length, code: lines.length - blank - comments, comments, imports: [...imports].slice(0, 60), symbols: symbols.slice(0, 200), deepestNesting, findings };
}

function indentUnit(lines: string[]): number {
  const counts = new Map<number, number>();
  for (const line of lines.slice(0, 500)) {
    const spaces = /^ +(?=\S)/.exec(line)?.[0].length ?? 0;
    for (const size of [2, 4]) if (spaces === size) counts.set(size, (counts.get(size) ?? 0) + 1);
  }
  return (counts.get(2) ?? 0) > 0 ? 2 : 4;
}

/** Lines until the indentation returns to the level where the block started. */
function blockLength(lines: string[], start: number): number {
  const depth = /^\s*/.exec(lines[start]!)![0].length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!line.trim()) continue;
    if (/^\s*/.exec(line)![0].length <= depth) return index - start + (/^\s*[})\]]/.test(line) ? 1 : 0);
  }
  return lines.length - start;
}
