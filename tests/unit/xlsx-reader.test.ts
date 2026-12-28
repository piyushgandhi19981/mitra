import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { AppError } from "@/server/errors";
import { readWorkbook } from "@/server/files/parse/xlsx";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";

/** The smallest package Excel would accept, so that every test shows exactly the XML it is about. */
function workbook(sheetData: string, extra: Record<string, string> = {}): Uint8Array {
  const parts: Record<string, string> = {
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="First" sheetId="1" r:id="rId1"/><sheet name="Hidden" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="${REL}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>` +
      `<Relationship Id="rId4" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${MAIN}"><sheetData>${sheetData}</sheetData></worksheet>`,
    "xl/worksheets/sheet2.xml": `<worksheet xmlns="${MAIN}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>secret</t></is></c></row></sheetData></worksheet>`,
    "xl/sharedStrings.xml": `<sst xmlns="${MAIN}"><si><t>plain</t></si><si><r><t>rich </t></r><r><rPr><b/></rPr><t>text &amp; more</t></r></si></sst>`,
    "xl/styles.xml":
      `<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="170" formatCode="dd/mm/yyyy hh:mm"/></numFmts>` +
      '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/></cellXfs></styleSheet>',
    ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));
}

const failure = (bytes: Uint8Array): unknown => {
  try {
    readWorkbook(bytes);
  } catch (error) {
    return error;
  }
  return null;
};

describe("readWorkbook", () => {
  it("reads every kind of cell", () => {
    const { sheets, truncated } = readWorkbook(
      workbook(
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="b"><v>1</v></c></row>' +
          '<row r="3"><c r="A3"><v>1.5</v></c><c r="B3" s="1"><v>46383</v></c><c r="C3" s="2"><v>46383.75</v></c><c r="D3"><f>1+1</f><v>2</v></c><c r="E3" t="str"><f>"a"</f><v>a</v></c></row>',
      ),
    );
    expect(truncated).toBe(false);
    expect(sheets[0]!.rows).toEqual([["plain", "rich text & more", null, true], [], [1.5, "2026-12-27", "2026-12-27T18:00", 2, "a"]]);
  });

  it("includes hidden sheets", () => {
    expect(readWorkbook(workbook("")).sheets.map(({ name, rows }) => [name, rows])).toEqual([["First", []], ["Hidden", [["secret"]]]]);
  });

  it("stops at the limits and says so", () => {
    const rows = Array.from({ length: 50 }, (_, row) => `<row r="${row + 1}">${["A", "B", "C"].map((column) => `<c r="${column}${row + 1}"><v>${row}</v></c>`).join("")}</row>`).join("");
    const { sheets, truncated } = readWorkbook(workbook(rows), { maxRows: 10, maxColumns: 2 });
    expect(truncated).toBe(true);
    expect(sheets[0]!.rows).toHaveLength(10);
    expect(sheets[0]!.rows[0]).toHaveLength(2);
  });

  it("does not reserve memory for a cell that claims to be far away", () => {
    const { sheets } = readWorkbook(workbook('<row r="1048576"><c r="XFD1048576"><v>1</v></c></row>'), { maxRows: 100 });
    expect(sheets[0]!.rows.length).toBeLessThanOrEqual(100);
  });

  it("does not expand entities", () => {
    const bomb = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY f SYSTEM "file:///etc/passwd">]>';
    const xml = `${bomb}<sst xmlns="${MAIN}"><si><t>&b;&f;</t></si><si><t>x</t></si></sst>`;
    const text = String(readWorkbook(workbook('<row r="1"><c r="A1" t="s"><v>0</v></c></row>', { "xl/sharedStrings.xml": xml })).sheets[0]!.rows[0]![0]);
    expect(text.length).toBeLessThan(20);
    expect(text).not.toContain("root:");
  });

  it.each([
    ["nothing", new Uint8Array()],
    ["random bytes", new Uint8Array(500).map((_, index) => (index * 31) % 256)],
    ["a cut-off archive", workbook("").slice(0, 300)],
    ["an archive that is not a workbook", zipSync({ "hello.txt": strToU8("hi") })],
    ["a workbook without sheets", workbook("", { "xl/workbook.xml": `<workbook xmlns="${MAIN}"/>` })],
    ["an old .xls file", Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(600).fill(0)])],
  ])("reports %s as an unreadable file", (_, bytes) => {
    expect(failure(bytes)).toBeInstanceOf(AppError);
  });

  it("survives broken XML", () => {
    const error = failure(workbook('<row r="1"><c r="A1" t="s"><v>99</v></c><c r="??"><v>abc</v></c><c'));
    expect(error === null || error instanceof AppError).toBe(true);
  });
});
