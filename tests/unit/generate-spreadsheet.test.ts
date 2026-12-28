import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildSpreadsheet } from "@/server/files/generate";
import type { SheetSpec } from "@/server/files/generate/types";
import { readWorkbook } from "@/server/files/parse/xlsx";
import { workbookFacts } from "@/server/tools/files";

async function build(...sheets: SheetSpec[]) {
  const bytes = await buildSpreadsheet({ title: "Test", sheets });
  const parts = Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]));
  return { bytes, parts, sheets: readWorkbook(bytes).sheets };
}

const prices: SheetSpec = {
  name: "Prices",
  columns: [{ header: "Item" }, { header: "Price", kind: "currency", currency: "INR" }, { header: "Qty", kind: "integer", total: "sum" }],
  rows: [["Pen", 12.5, 10], ["Desk", 1234567, 2], ["Lamp", "₹999.00", 3]],
  computed: [
    { header: "Amount", formula: "{Price}*{Qty}", kind: "currency", total: "sum" },
    { header: "With tax", formula: "ROUND({Amount}*(1+18/100), 2)" },
  ],
};

describe("buildSpreadsheet", () => {
  it("writes a workbook that its own reader understands", async () => {
    const { sheets } = await build(prices);
    expect(sheets[0]!.name).toBe("Prices");
    expect(sheets[0]!.rows[0]).toEqual(["Item", "Price", "Qty", "Amount", "With tax"]);
    expect(sheets[0]!.rows[1]).toEqual(["Pen", 12.5, 10, 125, 147.5]);
    expect(sheets[0]!.rows[3]).toEqual(["Lamp", 999, 3, 2997, 3536.46]);
  });

  it("stores formulas together with their results", async () => {
    const { parts } = await build(prices);
    const sheet = parts["xl/worksheets/sheet1.xml"]!;
    expect(sheet).toMatch(/<c r="D2"[^>]*><f>B2\*C2<\/f><v>125<\/v><\/c>/);
    expect(sheet).toMatch(/<f>SUBTOTAL\(109,C2:C4\)<\/f><v>15<\/v>|<f>SUM\(C2:C4\)<\/f><v>15<\/v>/);
    expect(sheet).toMatch(/<c r="D\d+"[^>]*><f>[^<]*D2:D4[^<]*<\/f><v>2472256<\/v>/);
  });

  it("freezes the header and adds a filter", async () => {
    const { parts } = await build(prices);
    expect(parts["xl/worksheets/sheet1.xml"]).toContain('state="frozen"');
    expect(parts["xl/worksheets/sheet1.xml"]).toContain("<autoFilter");
  });

  it("groups rupees the Indian way", async () => {
    const { parts } = await build(prices);
    expect(parts["xl/styles.xml"]).toMatch(/##\\?,##\\?,##0/);
  });

  it("keeps text that looks like a formula as text", async () => {
    const hostile = ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1+1", "\r=cmd|' /C calc'!A0", '=HYPERLINK("https://evil.example","x")'];
    const { parts, sheets } = await build({ name: "S", columns: [{ header: "=Header" }], rows: hostile.map((text) => [text]) });
    expect(parts["xl/worksheets/sheet1.xml"]).not.toContain("<f>");
    expect(sheets[0]!.rows.slice(1).map(([text]) => String(text).trim())).toEqual(hostile.map((text) => text.trim()));
  });

  it("escapes XML and drops characters it cannot hold", async () => {
    const { parts, sheets } = await build({ name: "S", columns: [{ header: "a<b>&\"c'" }], rows: [["x\u0000y\u0008z & <tag>"], ["\ud800 lone"], ["हिन्दी ₹ 😀"]] });
    expect(sheets[0]!.rows[0]).toEqual(["a<b>&\"c'"]);
    expect(sheets[0]!.rows[1]).toEqual(["xyz & <tag>"]);
    expect(sheets[0]!.rows[3]).toEqual(["हिन्दी ₹ 😀"]);
    for (const xml of Object.values(parts)) expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });

  it("copes with ragged and empty rows", async () => {
    const { sheets } = await build({ name: "S", columns: [{ header: "a" }, { header: "b" }], rows: [["1"], [], ["x", "y", "extra"], [null, "z"]] }, { name: "Empty", columns: [], rows: [] });
    expect(sheets).toHaveLength(2);
    expect(sheets[0]!.rows.flat()).toContain("extra");
  });

  it("writes real dates", async () => {
    const { sheets, parts } = await build({ name: "S", columns: [{ header: "Due", kind: "date" }], rows: [["2026-12-27"], ["not a date"]] });
    expect(sheets[0]!.rows.slice(1)).toEqual([["2026-12-27"], ["not a date"]]);
    expect(parts["xl/worksheets/sheet1.xml"]).toContain("<v>46383</v>");
  });

  it("makes sheet names valid and unique", async () => {
    const sheet = { columns: [{ header: "a" }], rows: [[1]] };
    const { sheets } = await build(...["Data", "data", "a/b:c*d?[e]\\f", "", "x".repeat(40), "x".repeat(40), "'quoted'", "History"].map((name) => ({ ...sheet, name })));
    const names = sheets.map(({ name }) => name);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
    for (const name of names) {
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(31);
      expect(name).not.toMatch(/[\\/:*?[\]]|^'|'$/);
    }
  });

  it("adds native charts that read from the sheet", async () => {
    for (const type of ["bar", "line", "pie"] as const) {
      const { parts } = await build({ ...prices, chart: { type, title: "Amounts & more", category: "Item", series: ["Amount"] } });
      const chart = parts["xl/charts/chart1.xml"]!;
      expect(chart).toContain(`<c:${type}Chart>`);
      expect(chart).toContain("Amounts &amp; more");
      expect(chart).toMatch(/<c:f>Prices!\$D\$2:\$D\$4<\/c:f>|<c:f>'Prices'!\$D\$2:\$D\$4<\/c:f>/);
      expect(parts["xl/drawings/drawing1.xml"]).toContain("graphicFrame");
      expect(parts["[Content_Types].xml"]).toContain("/xl/charts/chart1.xml");
    }
  });

  it.each(["WEBSERVICE(\"https://evil.example\")", "HYPERLINK(\"https://evil.example\")", "cmd|' /C calc'!A0", "'[book.xls]Sheet'!A1", "A1+B2", "{Missing}*2", "{Price}*", "{Loop}+1"])(
    "refuses the formula %s",
    async (formula) => {
      await expect(build({ ...prices, computed: [{ header: "Loop", formula }] })).rejects.toMatchObject({ code: "invalid_formula" });
    },
  );

  it("never leaves the file", async () => {
    const { parts } = await build({ ...prices, notes: "See https://example.org", chart: { type: "bar", title: "t", category: "Item", series: ["Qty"] } });
    for (const [name, xml] of Object.entries(parts)) if (name.endsWith(".rels")) expect(xml).not.toContain("External");
    expect(Object.keys(parts).some((name) => name.includes("externalLink"))).toBe(false);
  });
});

describe("what the model is told about a finished workbook", () => {
  it("names the real totals and the cells that only Excel can calculate", async () => {
    // Taken from a small local model that later claimed a total of 60000.
    const { sheets } = await build(
      { name: "Budget", columns: [{ header: "Category" }, { header: "Planned", kind: "currency", total: "sum" }], rows: [["Rent", 18000], ["Food", 12000], ["Savings", 22000]] },
      { name: "Totals", columns: [{ header: "Name" }, { header: "Value" }], rows: [["Total Planned", "=(SUM(B2:B8))"]] },
    );
    const facts = workbookFacts(sheets);
    expect(facts).toContain("Budget, Total: Planned = 52000.");
    expect(facts).toMatch(/do not state their results: Totals!B2\./);
  });

  it("stays silent when there is nothing to say", async () => {
    const { sheets } = await build({ name: "Names", columns: [{ header: "Name" }, { header: "City" }], rows: [["Asha", "Pune"]] });
    expect(workbookFacts(sheets)).toBe("");
  });
});
