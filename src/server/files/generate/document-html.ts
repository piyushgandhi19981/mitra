import { createHash } from "node:crypto";
import { groupRuns, type PreparedDocument } from "./document-model";
import type { Block, ListItem, Run } from "./markdown";
import { displayUrl, type Reference } from "./text";
import { COLOR, FOOTER_NOTE } from "./theme";

/**
 * Writes the document as one self-contained web page. It holds no scripts and loads nothing, and its content
 * security policy forbids both, so a page made from hostile text stays harmless wherever it is opened.
 */
export function writeHtml(document: PreparedDocument): string {
  const { title, subtitle, byline, references, notes, labels, hindi } = document;
  const policy = `default-src 'none'; style-src 'sha256-${createHash("sha256").update(CSS).digest("base64")}'; base-uri 'none'; form-action 'none'`;
  const body = [
    `<header>\n<h1>${escapeHtml(title)}</h1>`,
    subtitle && `<p class="subtitle">${escapeHtml(subtitle)}</p>`,
    byline && `<p class="byline">${escapeHtml(byline)}</p>`,
    "</header>",
    writeBlocks(document.blocks),
    notes.length && section("notes", labels.notes, notes.map((note, index) => `<li id="note-${index + 1}">${writeBlocks(note)}</li>`)),
    references.length && section("sources", labels.sources, references.map(sourceItem)),
    `<footer>${FOOTER_NOTE}</footer>`,
  ];
  return `<!doctype html>
<html lang="${hindi ? "hi" : "en"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
${body.filter(Boolean).join("\n")}
</main>
</body>
</html>
`;
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);

const anchor = (href: string, content: string) => `<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">${content}</a>`;

const section = (id: string, title: string, items: string[]) =>
  `<section id="${id}">\n<h2>${escapeHtml(title)}</h2>\n<ol>\n${items.join("\n")}\n</ol>\n</section>`;

function sourceItem({ id, title, href, detail }: Reference): string {
  const address = href ? `<br><span class="address">${anchor(href, escapeHtml(displayUrl(href)))}</span>` : "";
  const more = detail ? `<br><span class="detail">${escapeHtml(detail)}</span>` : "";
  return `<li id="source-${id}" value="${id}">${href ? anchor(href, escapeHtml(title)) : escapeHtml(title)}${address}${more}</li>`;
}

const writeBlocks = (blocks: Block[]): string => blocks.map(writeBlock).join("\n");

function writeBlock(block: Block): string {
  switch (block.type) {
    case "heading": {
      // The title is the only <h1>.
      const tag = `h${Math.min(6, block.level + 1)}`;
      return `<${tag}>${writeRuns(block.runs)}</${tag}>`;
    }
    case "paragraph":
      return `<p>${writeRuns(block.runs)}</p>`;
    case "quote":
      return `<blockquote>\n${writeBlocks(block.blocks)}\n</blockquote>`;
    case "code":
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    case "rule":
      return "<hr>";
    case "list":
      return writeList(block);
    case "table":
      return writeTable(block);
  }
}

function writeList({ ordered, start, items }: Extract<Block, { type: "list" }>): string {
  const open = ordered ? `<ol${start === 1 ? "" : ` start="${start}"`}>` : items.some((item) => item.checked !== null) ? '<ul class="tasks">' : "<ul>";
  return `${open}\n${items.map(writeItem).join("\n")}\n</${ordered ? "ol" : "ul"}>`;
}

function writeItem({ checked, blocks }: ListItem): string {
  const [first, ...rest] = blocks;
  const box = checked === null ? "" : `<span class="box" role="img" aria-label="${checked ? "Done" : "Open"}">${checked ? "☑" : "☐"}</span> `;
  // A single paragraph needs no <p>, which keeps simple lists compact.
  const content = first?.type === "paragraph" ? writeRuns(first.runs) : first ? writeBlock(first) : "";
  return `<li>${box}${content}${rest.length ? `\n${writeBlocks(rest)}` : ""}</li>`;
}

function writeTable({ align, header, rows }: Extract<Block, { type: "table" }>): string {
  const cells = (tag: string, runs: Run[][]) =>
    runs.map((cell, index) => `<${tag}${align[index] === "left" ? "" : ` class="${align[index]}"`}>${writeRuns(cell)}</${tag}>`).join("");
  const body = rows.map((row) => `<tr>${cells("td", row)}</tr>`).join("\n");
  return `<div class="table"><table>\n<thead><tr>${cells("th", header)}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table></div>`;
}

const TAGS = [["bold", "strong"], ["italic", "em"], ["strike", "del"]] as const;

const writeRuns = (runs: Run[]): string =>
  groupRuns(runs, "href").map(({ value, runs: linked }) => (value ? anchor(value, styled(linked, 0)) : styled(linked, 0))).join("");

function styled(runs: Run[], depth: number): string {
  const mark = TAGS[depth];
  if (!mark) return runs.map(leaf).join("");
  return groupRuns(runs, mark[0])
    .map(({ value, runs: marked }) => (value ? `<${mark[1]}>${styled(marked, depth + 1)}</${mark[1]}>` : styled(marked, depth + 1)))
    .join("");
}

function leaf(run: Run): string {
  if (run.text === "\n") return "<br>";
  if (run.note) return `<sup><a href="#note-${run.note}">${run.note}</a></sup>`;
  if (run.citation !== undefined) return `<a class="cite" href="#source-${run.citation}">[${run.citation}]</a>`;
  return run.code ? `<code>${escapeHtml(run.text)}</code>` : escapeHtml(run.text);
}

const color = (hex: string) => `#${hex.toLowerCase()}`;

const CSS = `
:root{--ink:${color(COLOR.ink)};--muted:${color(COLOR.muted)};--faint:${color(COLOR.faint)};--line:${color(COLOR.line)};--wash:${color(COLOR.wash)};--page:${color(COLOR.page)};--accent:${color(COLOR.accent)};--mark:${color(COLOR.marigold)}}
@media screen and (prefers-color-scheme:dark){:root{--ink:#f5f5f4;--muted:#d6d3d1;--faint:#a8a29e;--line:#44403c;--wash:#292524;--page:#1c1917;--accent:#f0b35a;--mark:#e08a1e}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:17px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,"Nirmala UI","Noto Sans Devanagari",sans-serif;-webkit-text-size-adjust:100%}
main{max-width:46rem;margin:0 auto;padding:4rem 1.5rem 3rem;overflow-wrap:break-word}
header{margin-bottom:2.5rem;padding-bottom:1.5rem;border-bottom:1px solid var(--line)}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:2.2em 0 .6em;break-after:avoid;text-wrap:balance}
h1{font-size:2.4rem;letter-spacing:-.015em;margin:0}
h2{font-size:1.55rem;letter-spacing:-.01em}
h3{font-size:1.2rem}
h4,h5,h6{font-size:1rem}
h2+h3,h3+h4{margin-top:1em}
p,ul,ol,blockquote,pre,.table{margin:0 0 1.1em}
.subtitle{margin:.6rem 0 0;font-size:1.2rem;color:var(--muted)}
.byline{margin:.6rem 0 0;font-size:.92rem;color:var(--muted)}
a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:.18em}
.cite{font-size:.82em;text-decoration:none;white-space:nowrap}
sup a{text-decoration:none}
ul,ol{padding-left:1.5em}
li{margin:.3em 0}
li::marker{color:var(--accent)}
li>ul,li>ol{margin:.3em 0}
.tasks{list-style:none;padding-left:.2em}
.box{color:var(--accent)}
blockquote{margin-left:0;padding:.1em 0 .1em 1.2em;border-left:3px solid var(--mark);color:var(--muted)}
blockquote>:last-child{margin-bottom:0}
code{font-family:ui-monospace,Consolas,"Cascadia Mono",Menlo,monospace;font-size:.88em;background:var(--wash);border:1px solid var(--line);border-radius:4px;padding:.1em .3em}
pre{background:var(--wash);border:1px solid var(--line);border-radius:8px;padding:1em 1.2em;overflow-x:auto;line-height:1.5}
pre code{background:none;border:0;padding:0}
hr{border:0;border-top:1px solid var(--line);margin:2.5em 0}
.table{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:.94em}
th,td{padding:.55em .8em;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
th{background:var(--wash);border-bottom:1.5px solid var(--ink)}
.right{text-align:right;font-variant-numeric:tabular-nums}
.center{text-align:center}
section{margin-top:3rem;padding-top:.5rem;border-top:1px solid var(--line)}
section h2{margin-top:1.2em}
.address,.detail{font-size:.88em;color:var(--muted)}
.address a{color:inherit;word-break:break-all}
:target{background:color-mix(in srgb,var(--mark) 18%,transparent)}
footer{margin-top:3rem;font-size:.85rem;color:var(--muted)}
@page{size:A4;margin:18mm}
@media print{body{font-size:10.5pt;line-height:1.5}main{max-width:none;padding:0}pre{white-space:pre-wrap}tr,pre,blockquote,li{break-inside:avoid}thead{display:table-header-group}.table{overflow:visible}}
`;
