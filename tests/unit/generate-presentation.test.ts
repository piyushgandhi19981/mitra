import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildPresentation } from "@/server/files/generate";
import type { PresentationSpec, SlideSpec } from "@/server/files/generate/types";

async function build(slides: SlideSpec[], extra: Partial<PresentationSpec> = {}) {
  const bytes = await buildPresentation({ title: "Deck", slides, ...extra });
  const parts = Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]));
  const count = Object.keys(parts).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length;
  const deck = Array.from({ length: count }, (_, index) => parts[`ppt/slides/slide${index + 1}.xml`]!);
  return { parts, deck, texts: deck.map((xml) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(([, text]) => text).join("")) };
}

const chart = { type: "bar" as const, categories: ["a", "b"], series: [{ name: "Sales", values: [1, 2] }] };

describe("buildPresentation", () => {
  it("draws every layout with native objects", async () => {
    const { parts, deck, texts } = await build([
      { title: "Content", bullets: ["**Bold** start", "second"], notes: "Say <this> & that" },
      { title: "Section", layout: "section" },
      { title: "Columns", layout: "two_column", columnTitles: ["Before", "After"], bullets: ["left"], bulletsRight: ["right"] },
      { title: "Quote", layout: "quote", quote: { text: "To be", by: "Hamlet" } },
      { title: "Number", layout: "big_number", bigNumber: { value: "42%", label: "of everything" } },
      { title: "Table", table: { headers: ["h1", "h2"], rows: [["c1", "5"]] } },
      { title: "Chart", chart },
    ]);
    expect(deck).toHaveLength(8);
    const expected = ["Deck", "Bold start", "Section", "Before", "Hamlet", "42%", "c1", "Chart"];
    expected.forEach((text, index) => expect(texts[index]).toContain(text));
    expect(deck[6]).toContain("<a:tbl>");
    expect(deck[7]).toContain("graphicFrame");
    expect(parts["ppt/charts/chart1.xml"] ?? Object.entries(parts).find(([name]) => /charts\/chart\d+\.xml$/.test(name))?.[1]).toContain("<c:barChart>");
    expect(parts["ppt/notesSlides/notesSlide2.xml"]).toContain("Say &lt;this&gt; &amp; that");
  });

  it("continues long content on another slide without losing any of it", async () => {
    const bullets = Array.from({ length: 8 }, (_, index) => `Point ${index + 1} ${"with a rather long explanation ".repeat(9)}`);
    const rows = Array.from({ length: 12 }, (_, index) => [`Row ${index + 1}`, "a long text for a cell that needs many lines ".repeat(3), "x"]);
    const { texts } = await build([{ title: "Long", bullets }, { title: "Rows", table: { headers: ["a", "b", "c"], rows } }]);
    expect(texts.filter((text) => text.includes("Long")).length).toBeGreaterThan(1);
    expect(texts.some((text) => text.includes("Long (continued)"))).toBe(true);
    const all = texts.join(" ");
    for (let index = 1; index <= 8; index += 1) expect(all).toContain(`Point ${index} `);
    for (let index = 1; index <= 12; index += 1) expect(all).toContain(`Row ${index}`);
  });

  it("shows everything a slide describes, whatever its layout", async () => {
    const { texts, deck } = await build([
      { title: "All", layout: "quote", bullets: ["bullet text"], bulletsRight: ["right text"], quote: { text: "quote text" }, bigNumber: { value: "7", label: "label text" }, table: { headers: ["head text"], rows: [["cell text"]] }, chart },
    ]);
    const all = texts.join(" ");
    for (const text of ["bullet text", "right text", "quote text", "label text", "head text", "cell text"]) expect(all).toContain(text);
    expect(deck.some((xml) => xml.includes("drawingml/2006/chart"))).toBe(true);
  });

  it("ends with the sources and links citations to them", async () => {
    const { texts, parts } = await build([{ title: "One", bullets: ["Fact [1], unknown [7]"] }], {
      sources: [{ id: 1, title: "Report & data", kind: "web", url: "https://example.org/?a=1&b=2", retrievedAt: "2026-12-20T10:00:00.000Z" }],
    });
    expect(texts.at(-1)).toContain("Sources");
    expect(texts.at(-1)).toContain("Report &amp; data");
    expect(texts[1]).toContain("unknown [7]");
    expect(parts["ppt/slides/_rels/slide2.xml.rels"]).toContain("https://example.org/?a=1&amp;b=2");
  });

  it("escapes text, drops illegal characters and refuses unsafe links", async () => {
    const { parts } = await build([{ title: "A & <b> \u0001", bullets: ["[x](javascript:alert(1))", "<script>\u0008", "\ud800"], table: { headers: ["<t>"], rows: [["&"]] }, chart: { ...chart, categories: ["<&>", "\u0002"] } }], { title: "T & <u>", author: "A & B" });
    for (const [name, xml] of Object.entries(parts)) {
      if (!/\.(xml|rels)$/.test(name)) continue;
      expect(xml, name).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
      expect(xml, name).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i);
      expect(xml, name).not.toMatch(/Target="javascript/i);
    }
  });

  it("copes with missing and uneven data", async () => {
    const uneven: SlideSpec[] = [
      { title: "" },
      { title: "Chart", chart: { type: "line", categories: ["a"], series: [{ name: "", values: [1, 2, Number.NaN] }, { name: "empty", values: [] }] } },
      { title: "Pie", chart: { type: "pie", categories: ["a", "b"], series: [{ name: "s", values: [-1, 2] }] } },
      { title: "Table", table: { headers: ["a"], rows: [["1", "2"], []] } },
    ];
    const { parts } = await build(uneven);
    for (const [name, xml] of Object.entries(parts)) if (/charts\/chart\d+\.xml$/.test(name)) expect(xml).not.toMatch(/<c:v>\s*<\/c:v>\s*<\/c:pt>|NaN/);
    expect((await build([])).deck).toHaveLength(1);
  });

  it("leaves a consistent package", async () => {
    const { parts } = await build([{ title: "हिन्दी", bullets: ["क्षेत्र **और** राज्य"] }, { title: "T", table: { headers: ["a"], rows: [["b"]] } }]);
    const listed = [...parts["[Content_Types].xml"]!.matchAll(/PartName="\/([^"]+)"/g)].map(([, name]) => name!);
    for (const name of listed) expect(Object.keys(parts)).toContain(name);
    for (const [name, xml] of Object.entries(parts)) {
      if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
      const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map(([, id]) => id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const [paragraph] of xml.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)) expect(paragraph.match(/<a:pPr\b/g)?.length ?? 0).toBeLessThanOrEqual(1);
    }
    expect(parts["ppt/slides/slide2.xml"]).toContain('<a:cs typeface="Nirmala UI"');
  });
});
