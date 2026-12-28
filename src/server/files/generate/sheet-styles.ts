import { escapeAttribute, XML_HEADER } from "./ooxml";
import { COLOR, OFFICE_FONT } from "./theme";

/** Collects the cell styles a workbook uses and writes them as xl/styles.xml. */

export interface CellStyle {
  font?: keyof typeof FONTS;
  fill?: keyof typeof FILLS;
  border?: keyof typeof BORDERS;
  /** Excel number format code. */
  format?: string;
  align?: "left" | "right" | "center";
  vertical?: "center" | "top" | "bottom";
  indent?: number;
  wrap?: boolean;
  /** Keeps text such as "=1+1" as text even after the reader edits the cell. */
  literal?: boolean;
}

const font = (size: number, color: string, bold = false) =>
  `<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${color}"/><name val="${OFFICE_FONT.body}"/><family val="2"/><scheme val="minor"/></font>`;
const solid = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
const border = (top: string, bottom: string) => `<border><left/><right/>${top}${bottom}<diagonal/></border>`;
const edge = (name: string, style: string, color: string) => `<${name} style="${style}"><color rgb="FF${color}"/></${name}>`;

const FONTS = {
  body: font(11, COLOR.ink),
  title: font(16, COLOR.ink, true),
  header: font(11, COLOR.page, true),
  total: font(11, COLOR.ink, true),
  note: font(10, COLOR.muted),
};
const FILLS = {
  none: '<fill><patternFill patternType="none"/></fill>',
  // Excel reserves the second fill for this pattern.
  reserved: '<fill><patternFill patternType="gray125"/></fill>',
  header: solid(COLOR.ink),
  total: solid(COLOR.wash),
};
const BORDERS = {
  none: border("<top/>", "<bottom/>"),
  row: border("<top/>", edge("bottom", "thin", COLOR.line)),
  total: border(edge("top", "thin", COLOR.ink), "<bottom/>"),
};

const position = (table: Record<string, string>, key: string) => Object.keys(table).indexOf(key);
/** Numbers below this belong to the formats that are built into Excel. */
const FIRST_FORMAT = 164;

export class StyleSheet {
  private readonly formats: string[] = [];
  private readonly conditional: string[] = [];
  private readonly styles: string[] = [];
  private readonly known = new Map<string, number>();

  constructor() {
    this.id({});
  }

  /** The number a cell uses to refer to this style. */
  id(style: CellStyle): number {
    const key = JSON.stringify(style, Object.keys(style).sort());
    const existing = this.known.get(key);
    if (existing !== undefined) return existing;
    this.styles.push(this.write(style));
    this.known.set(key, this.styles.length - 1);
    return this.styles.length - 1;
  }

  /** The number a conditional formatting rule uses to refer to this number format. */
  conditionalId(code: string): number {
    if (!this.conditional.includes(code)) this.conditional.push(code);
    return this.conditional.indexOf(code);
  }

  private write(style: CellStyle): string {
    const { align, indent, wrap, vertical = "center" } = style;
    const alignment =
      `<alignment${align ? ` horizontal="${align}"` : ""} vertical="${vertical}"${wrap ? ' wrapText="1"' : ""}` + `${indent ? ` indent="${indent}"` : ""}/>`;
    return (
      `<xf numFmtId="${this.format(style.format)}" fontId="${position(FONTS, style.font ?? "body")}" fillId="${position(FILLS, style.fill ?? "none")}" ` +
      `borderId="${position(BORDERS, style.border ?? "none")}" xfId="0"${style.literal ? ' quotePrefix="1"' : ""} ` +
      `applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`
    );
  }

  private format(code = ""): number {
    if (!code) return 0;
    if (!this.formats.includes(code)) this.formats.push(code);
    return FIRST_FORMAT + this.formats.indexOf(code);
  }

  toXml(): string {
    const list = (name: string, items: string[]) => (items.length ? `<${name} count="${items.length}">${items.join("")}</${name}>` : "");
    const format = (code: string, id: number) => `<numFmt numFmtId="${id}" formatCode="${escapeAttribute(code)}"/>`;
    const formats = this.formats.map((code, index) => format(code, FIRST_FORMAT + index));
    const conditional = this.conditional.map((code, index) => `<dxf>${format(code, FIRST_FORMAT + this.formats.length + index)}</dxf>`);
    return (
      `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${list("numFmts", formats)}` +
      `${list("fonts", Object.values(FONTS))}${list("fills", Object.values(FILLS))}${list("borders", Object.values(BORDERS))}` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `${list("cellXfs", this.styles)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `${list("dxfs", conditional)}<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`
    );
  }
}
