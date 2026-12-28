import { createHash } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { buildDocument } from "@/server/files/generate";
import { readMarkdown } from "@/server/files/generate/markdown";
import type { DocumentFormat, DocumentSpec } from "@/server/files/generate/types";
import type { Source } from "@/shared/types";

const FORMATS: DocumentFormat[] = ["docx", "pdf", "html", "md"];

const sources: Source[] = [
  { id: 1, title: "Annual <report> & more", kind: "web", url: "https://example.org/report?a=1&b=2", retrievedAt: "2026-12-20T10:00:00.000Z" },
  { id: 2, title: "Notes.pdf", kind: "file", fileId: "f", location: "page 3", retrievedAt: "2026-12-20T10:00:00.000Z" },
];

const text = async (spec: Partial<DocumentSpec>, format: "html" | "md") => (await buildDocument({ title: "Title", markdown: "", ...spec }, format)).toString("utf8");

async function docx(spec: Partial<DocumentSpec>): Promise<Record<string, string>> {
  const bytes = await buildDocument({ title: "Title", markdown: "", ...spec }, "docx");
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]));
}

async function pdf(spec: Partial<DocumentSpec>): Promise<{ raw: string; pages: string[] }> {
  const bytes = await buildDocument({ title: "Title", markdown: "", ...spec }, "pdf");
  const { text: pages } = await extractText(await getDocumentProxy(new Uint8Array(bytes)));
  return { raw: bytes.toString("latin1"), pages };
}

describe("buildDocument", () => {
  it.each(FORMATS)("writes the title block, the text and the sources as %s", async (format) => {
    const spec: DocumentSpec = { title: "Quarterly review", subtitle: "Third quarter", author: "Asha", date: "2026-12-27", markdown: "Sales rose [1], costs fell [2].", sources };
    const bytes = await buildDocument(spec, format);
    const content = { docx: async () => (await docx(spec))["word/document.xml"]!, pdf: async () => (await pdf(spec)).pages.join("\n"), html: async () => bytes.toString(), md: async () => bytes.toString() };
    const written = await content[format]();
    for (const part of ["Quarterly review", "Third quarter", "Asha", "27 December 2026", "Sales rose", "Sources", "Notes.pdf", "page 3"]) expect(written).toContain(part);
  });

  it.each(FORMATS)("survives empty and hostile input as %s", async (format) => {
    const hostile = ["", "\u0000\u0008\ud800", "[1]: x\n[^a]\n\n[^a]: [^a]", "| a |\n|---|\n| b | c | d |\n||", "> ".repeat(3000) + "deep", "- ".repeat(500) + "x", "```\nnever closed", "#".repeat(9), "*".repeat(2000)];
    for (const markdown of hostile) expect((await buildDocument({ title: "\u0001", markdown, sources: [] }, format)).length).toBeGreaterThan(0);
  });
});

describe("safety of documents", () => {
  const attack = [
    "[click](javascript:alert(1)) [data](data:text/html,x) [file](file:///etc/passwd) [vb](VBScript:x) [ok](https://example.org/ok) [mail](mailto:a@example.org)",
    "<script>alert(1)</script>",
    'before <img src=x onerror="alert(2)"> after',
    '<iframe src="https://evil.example"></iframe>',
    "![picture](https://evil.example/pixel.png)",
    "<javascript:alert(3)>",
  ].join("\n\n");

  it("never turns dangerous addresses into links", async () => {
    const [html, md, word, print] = await Promise.all([text({ markdown: attack }, "html"), text({ markdown: attack }, "md"), docx({ markdown: attack }), pdf({ markdown: attack })]);
    expect([...html.matchAll(/href="([^"#][^"]*)"/g)].map(([, href]) => href).every((href) => /^(https?|mailto):/.test(href!))).toBe(true);
    expect([...md.matchAll(/\]\(<?([^)>]+)/g)].every(([, href]) => /^(https?|mailto):/.test(href!))).toBe(true);
    expect(readMarkdown(md).blocks.flatMap((block) => ("runs" in block ? block.runs : [])).every((run) => !run.href || /^(https?|mailto):/.test(run.href))).toBe(true);
    expect(word["word/_rels/document.xml.rels"]).toContain("https://example.org/ok");
    expect(word["word/_rels/document.xml.rels"]).not.toMatch(/javascript|vbscript|data:|file:/i);
    expect([...print.raw.matchAll(/\/URI \(([^)]*)\)/g)].map(([, href]) => href)).toEqual(["https://example.org/ok", "mailto:a@example.org", "https://evil.example/pixel.png"]);
  });

  it("shows raw HTML as text and loads nothing", async () => {
    const html = await text({ title: "<script>t</script>", subtitle: '"><img src=x>', markdown: attack }, "html");
    expect(html).not.toMatch(/<(script|img|iframe|object|embed|link|base|form)\b/i);
    expect(html).not.toMatch(/\son\w+=/i.exec(html.replace(/&[a-z#0-9]+;[^<]*/g, ""))?.[0] ?? "never");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain(`'sha256-${createHash("sha256").update(style).digest("base64")}'`);
    expect(await text({ markdown: attack }, "md")).toContain("\\<script>");
  });

  it("escapes XML in Word files", async () => {
    const parts = await docx({ title: "A & B <c>", markdown: 'Text with <x> & "quotes" \u0007 and `code <y>`.', sources });
    expect(parts["word/document.xml"]).toContain("A &amp; B &lt;c&gt;");
    for (const [name, xml] of Object.entries(parts)) if (/\.(xml|rels)$/.test(name)) expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });
});

describe("citations", () => {
  const spec = { markdown: "Known [1], both [1, 2], unknown [9], code `[1]`.", sources };

  it("link to the source they name and leave other numbers alone", async () => {
    const html = await text(spec, "html");
    expect(html.match(/href="#source-1"/g)).toHaveLength(2);
    expect(html).toContain('id="source-2"');
    expect(html).toContain("unknown [9]");
    expect(html).toContain("<code>[1]</code>");
    const word = (await docx(spec))["word/document.xml"]!;
    expect(word.match(/w:anchor="source_1"/g)).toHaveLength(2);
    expect(word).toContain('w:name="source_2"');
    const { raw } = await pdf(spec);
    expect(raw.match(/\/D \(source-1\)/g)).toHaveLength(2);
    expect(raw).not.toContain("(source-9)");
  });

  it("replaces a hand-written source list but keeps one that says more", async () => {
    const list = (entry: string) => `Text [1].\n\n## Sources\n\n1. ${entry}\n`;
    expect(await text({ markdown: list("Notes.pdf"), sources }, "html")).not.toMatch(/<h2>Sources<\/h2>\s*<ol>\s*<li>Notes/);
    expect(await text({ markdown: list("Another book"), sources }, "html")).toContain("Another book");
  });
});

describe("Word documents", () => {
  it("use real styles, lists, tables and page numbers", async () => {
    const parts = await docx({ markdown: "# One\n\n## Two\n\n- a\n  - b\n\n1. x\n\n| h | n |\n|---|---|\n| c | 1 |\n\n> quote\n\n```js\ncode()\n```\n\nNote[^1].\n\n[^1]: The note." });
    const body = parts["word/document.xml"]!;
    for (const mark of ['w:val="Heading1"', 'w:val="Heading2"', "<w:numPr>", "<w:tbl>", "<w:tblHeader", 'w:val="Quote"', 'w:val="Code"', "<w:footnoteReference"]) expect(body).toContain(mark);
    expect(parts["word/footer1.xml"]).toContain("NUMPAGES");
    expect(parts["word/footnotes.xml"]).toContain("The note.");
    expect(Object.keys(parts).filter((name) => name.endsWith("/"))).toEqual([]);
  });
});

describe("PDF files", () => {
  it("continue a long table on the next pages and repeat its header", async () => {
    const rows = Array.from({ length: 60 }, (_, index) => `| Row ${index + 1} | ${index * 7} |`);
    const { pages } = await pdf({ markdown: ["| Name of the row | Amount |", "|---|---|", ...rows].join("\n") });
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page).toContain("Name of the row");
    const all = pages.join("\n");
    for (let index = 1; index <= 60; index += 1) expect(all).toMatch(new RegExp(`Row ${index}\\b`));
    expect(pages[0]).toContain(`Page 1 of ${pages.length}`);
  });

  it("break words that are longer than a line", async () => {
    const word = "abcdefghij".repeat(60);
    const { pages } = await pdf({ markdown: `${word}\n\n| a |\n|---|\n| ${word} |\n\n\`\`\`\n${word}\n\`\`\`` });
    expect(pages.join("").replace(/\s/g, "").split("abcdefghij").length - 1).toBe(180);
  });

  it("split a table cell that is taller than a page", async () => {
    const { pages } = await pdf({ markdown: `| a |\n|---|\n| ${"many words in one cell ".repeat(900)} end |` });
    expect(pages.length).toBeGreaterThan(2);
  });

  it("keep headings with the text below them", async () => {
    const section = (index: number) => `## Heading ${index}\n\n${"Some text that fills a couple of lines on the page. ".repeat(4)}`;
    const { pages } = await pdf({ markdown: Array.from({ length: 40 }, (_, index) => section(index + 1)).join("\n\n") });
    for (const page of pages) expect(page.replace(/Prepared with Mitra[\s\S]*$/, "").trim()).not.toMatch(/Heading \d+$/);
  });

  it("embed fonts for Hindi and keep the real text for searching", async () => {
    const { raw } = await pdf({ title: "हिन्दी प्रतिवेदन", markdown: "क्षेत्र में प्रदर्शन, cost ₹5,000 → ₹6,000" });
    expect(raw).toContain("NotoSansDevanagari");
    expect(raw).toContain("/Lang (hi)");
    expect(raw).toContain("/ToUnicode");
  });

  it("do not mix up vowels when Hindi text is copied", async () => {
    // "को" comes first and draws its vowel with the glyph that "असमानता" and "भाषा" need.
    const { pages } = await pdf({ markdown: "को सोना, असमानता, भाषा, **को असमानता**" });
    expect(pages[0]).toContain("असमानता");
    expect(pages[0]).toContain("भाषा");
    expect(pages[0]!.match(/असमानता/g)).toHaveLength(2);
  });
});

describe("Markdown files", () => {
  it("say the same when they are read again", async () => {
    const markdown = "Para with **bold *both* text**, `a|b`, ~~old~~ and [link](https://example.org/a_(b)).\n\n1. one\n   - two\n2. three\n\n| a\\|b | n |\n| --- | ---: |\n| x | 1 |\n\n> quote\n\n```js\nlet a = 1;\n```\n\n- [x] done\n- [ ] open\n\n\\# no heading, 2 \\* 3, snake_case_name";
    const written = await text({ markdown }, "md");
    expect(readMarkdown(written.replace("# Title\n\n", "")).blocks).toEqual(readMarkdown(markdown).blocks);
  });
});
