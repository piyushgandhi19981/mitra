import { groupRuns, type PreparedDocument } from "./document-model";
import { runsText, type Block, type ListItem, type Run } from "./markdown";
import { displayUrl, type Reference } from "./text";

/**
 * Writes the document back as clean GitHub-flavoured Markdown. Because it is written from the document model and
 * not copied from the source, raw HTML and unsafe links cannot survive.
 */
export function writeMarkdown(document: PreparedDocument): string {
  const links = new Map(document.references.map(({ id, href }) => [id, href]));
  const write = new MarkdownWriter(links);
  const parts = [
    `# ${escapeText(document.title)}`,
    escapeText(document.subtitle),
    escapeText(document.byline),
    // One "#" belongs to the title.
    write.blocks(document.blocks.map((block) => (block.type === "heading" ? { ...block, level: block.level + 1 } : block))),
  ];
  if (document.references.length) parts.push(`## ${escapeText(document.labels.sources)}`, document.references.map(referenceLine).join("\n"));
  document.notes.forEach((note, index) => parts.push(`[^${index + 1}]: ${indent(write.blocks(note), "    ")}`));
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

const referenceLine = ({ id, title, href, detail }: Reference): string => {
  const name = href ? link(escapeText(title), href) : escapeText(title);
  const site = href ? displayUrl(href).split("/")[0]! : "";
  return `- [${id}] ${[name, site, detail].filter(Boolean).map((part, index) => (index ? escapeText(part) : part)).join(" · ")}`;
};

const indent = (text: string, space: string) => text.replace(/\n(?!\n)/g, `\n${space}`);

class MarkdownWriter {
  constructor(private readonly links: Map<number, string | null>) {}

  blocks(blocks: Block[]): string {
    return blocks.map((block, index) => this.block(block, blocks[index - 1])).join("\n\n");
  }

  private block(block: Block, previous: Block | undefined): string {
    switch (block.type) {
      case "heading":
        return `${"#".repeat(Math.min(6, block.level))} ${this.line(block.runs)}`;
      case "paragraph":
        return escapeStart(this.inline(block.runs));
      case "quote":
        return this.blocks(block.blocks).replace(/^/gm, "> ").replace(/ +$/gm, "");
      case "code":
        return codeBlock(block.text, block.language);
      case "rule":
        return "---";
      case "table":
        return this.table(block);
      case "list":
        // Two lists in a row need different markers, or they would grow together.
        return this.list(block, previous?.type === "list" && previous.ordered === block.ordered);
    }
  }

  private list(list: Extract<Block, { type: "list" }>, otherMarker: boolean): string {
    const loose = list.items.some((item) => item.blocks.filter((block) => block.type !== "list").length > 1);
    const items = list.items.map((item, index) => {
      const marker = list.ordered ? `${list.start + index}${otherMarker ? ")" : "."} ` : otherMarker ? "* " : "- ";
      return marker + indent(this.item(item, loose), " ".repeat(marker.length));
    });
    return items.join(loose ? "\n\n" : "\n");
  }

  private item({ checked, blocks }: ListItem, loose: boolean): string {
    const text = blocks.map((block, index) => this.block(block, blocks[index - 1])).join(loose ? "\n\n" : "\n");
    return checked === null ? text : `[${checked ? "x" : " "}] ${text}`;
  }

  private table({ align, header, rows }: Extract<Block, { type: "table" }>): string {
    const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
    const rule = align.map((side) => (side === "right" ? "---:" : side === "center" ? ":---:" : "---"));
    // Pipes end a cell even inside code, so the whole cell is escaped last.
    const cells = (runs: Run[][]) => runs.map((cell) => this.line(cell).replaceAll("|", "\\|"));
    return [row(cells(header)), row(rule), ...rows.map((cellsOfRow) => row(cells(cellsOfRow)))].join("\n");
  }

  private line(runs: Run[]): string {
    return this.inline(runs.map((run) => (run.text === "\n" ? { ...run, text: " " } : run))).replace(/\s*\n\s*/g, " ").trim();
  }

  private inline(runs: Run[]): string {
    return groupRuns(runs, "href")
      .map(({ value, runs: linked }) => {
        if (!value) return this.styled(linked);
        return runsText(linked) === value ? `<${value}>` : link(this.styled(linked), value);
      })
      .join("")
      .trim();
  }

  private styled(runs: Run[], marks: Mark[] = MARKS): string {
    const [mark, ...rest] = marks;
    if (!mark) return runs.map((run) => this.leaf(run)).join("");
    return groupRuns(runs, mark.key)
      .map(({ value, runs: marked }) => (value ? surround(this.styled(marked, rest), mark.sign) : this.styled(marked, rest)))
      .join("");
  }

  private leaf(run: Run): string {
    if (run.text === "\n") return "\\\n";
    if (run.note) return `[^${run.note}]`;
    if (run.citation !== undefined) {
      const href = this.links.get(run.citation);
      return href ? link(`[${run.citation}]`, href) : `[${run.citation}]`;
    }
    return run.code ? codeSpan(run.text) : escapeText(run.text);
  }
}

type Mark = { key: "bold" | "italic" | "strike"; sign: string };
const MARKS: Mark[] = [
  { key: "bold", sign: "**" },
  { key: "italic", sign: "*" },
  { key: "strike", sign: "~~" },
];

/** Marks only work when they touch the text, so spaces move outside. */
function surround(text: string, sign: string): string {
  const [, before = "", inner = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  return inner ? `${before}${sign}${inner}${sign}${after}` : text;
}

const link = (label: string, href: string): string => `[${label}](${/[()]/.test(href) ? `<${href}>` : href})`;

const longestTicks = (text: string) => Math.max(0, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));

function codeSpan(text: string): string {
  if (!text) return "";
  const fence = "`".repeat(longestTicks(text) + 1);
  const space = /^`|`$|^ .* $/.test(text) ? " " : "";
  return `${fence}${space}${text}${space}${fence}`;
}

function codeBlock(text: string, language: string): string {
  const fence = "`".repeat(Math.max(3, longestTicks(text) + 1));
  return `${fence}${/^[\w+#.-]+$/.test(language) ? language : ""}\n${text}\n${fence}`;
}

/** Escapes what Markdown would read as formatting, but not more: people also read the file as plain text. */
const escapeText = (text: string): string =>
  text
    .replaceAll("\u00a0", " ")
    .replace(/[\\`*[\]<~]/g, "\\$&")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/&(?=#?\w+;)/g, "\\&");

/** At the start of a line some characters begin a heading, a list, a quote or a rule. */
const escapeStart = (text: string): string =>
  text.replace(/^([ \t]*)(#{1,6}(?=\s|$)|>|[-+](?=\s|$)|=+\s*$|-{2,}|\|)/gm, "$1\\$2").replace(/^([ \t]*\d{1,9})([.)])(?=\s|$)/gm, "$1\\$2");
