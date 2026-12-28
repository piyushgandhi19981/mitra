import {
  AlignmentType, Bookmark, BorderStyle, Document, ExternalHyperlink, Footer, FootnoteReferenceRun, HeadingLevel, InternalHyperlink, LevelFormat, LineRuleType,
  Packer, PageNumber, Paragraph, ShadingType, Tab, Table, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, WidthType,
  type IParagraphOptions, type IRunOptions, type NumberingDefinition, type ParagraphChild,
} from "docx";
import { unzipSync } from "fflate";
import { groupRuns, runsText, type PreparedDocument } from "./document-model";
import type { Align, Block, Run } from "./markdown";
import { textWidth } from "./metrics";
import { zipParts } from "./ooxml";
import { fitTable } from "./table-layout";
import { displayUrl, type Reference } from "./text";
import { CHART_COLORS, COLOR, FOOTER_NOTE, headingSize, OFFICE_FONT, PAGE, SPACE, TYPE } from "./theme";

/** Writes the document for Word, with real styles, lists, footnotes and links, so it stays easy to edit. */
export async function writeDocx(document: PreparedDocument): Promise<Buffer> {
  const writer = new DocxWriter();
  const children = [...titleBlock(document), ...writer.blocks(document.blocks), ...writer.sources(document)];
  const footnotes = Object.fromEntries(document.notes.map((note, index) => [String(index + 1), { children: writer.footnote(note) }]));
  const file = new Document({
    title: document.title,
    creator: "Mitra",
    lastModifiedBy: "Mitra",
    styles: STYLES,
    theme: THEME,
    numbering: { config: writer.numbering() },
    footnotes,
    sections: [{ properties: { page: { size: { width: twips(PAGE.width), height: twips(PAGE.height) }, margin: PAGE_MARGIN } }, footers: { default: pageFooter() }, children }],
  });
  const packed = await Packer.toBuffer(file);
  // Packed again because the library adds folder entries, which some versions of Word refuse to open.
  return zipParts(unzipSync(packed));
}

const twips = (points: number) => Math.round(points * 20);
const halfPoints = (points: number) => Math.round(points * 2);

const TEXT_WIDTH = PAGE.width - 2 * SPACE.margin;
const PAGE_MARGIN = { top: twips(SPACE.margin), bottom: twips(SPACE.margin), left: twips(SPACE.margin), right: twips(SPACE.margin), footer: twips(34) };

/* ------------------------------------------------------------------ styles */

const FONT = { ascii: OFFICE_FONT.body, hAnsi: OFFICE_FONT.body, cs: OFFICE_FONT.complex, eastAsia: OFFICE_FONT.body };
const MONO = { ascii: OFFICE_FONT.mono, hAnsi: OFFICE_FONT.mono, cs: OFFICE_FONT.complex, eastAsia: OFFICE_FONT.mono };
/** Word calls 240 a single line. */
const LINE = 280;

const heading = (level: number) => ({
  run: { font: FONT, size: halfPoints(headingSize(level)), bold: true, color: level === 3 ? COLOR.accent : COLOR.ink },
  paragraph: {
    spacing: { before: twips(SPACE.beforeHeading[level - 1] ?? 10), after: twips(SPACE.afterHeading[level - 1] ?? 3), line: 252, lineRule: LineRuleType.AUTO },
    keepNext: true,
    keepLines: true,
  },
});

const plain = (id: string, name: string, size: number, color: string, after: number, next = "Normal") => ({
  id, name, next, basedOn: "Normal", quickFormat: true, run: { size: halfPoints(size), color }, paragraph: { spacing: { after: twips(after) } },
});

const STYLES = {
  default: {
    document: {
      run: { font: FONT, size: halfPoints(TYPE.body), color: COLOR.ink, language: { value: "en-IN", bidirectional: "hi-IN" } },
      paragraph: { spacing: { before: 0, after: twips(SPACE.paragraph), line: LINE, lineRule: LineRuleType.AUTO } },
    },
    title: {
      run: { font: FONT, size: halfPoints(TYPE.title), bold: true, color: COLOR.ink },
      paragraph: { spacing: { before: 0, after: twips(4), line: 240, lineRule: LineRuleType.AUTO }, keepNext: true },
    },
    heading1: heading(1), heading2: heading(2), heading3: heading(3), heading4: heading(4), heading5: heading(5), heading6: heading(6),
    hyperlink: { run: { color: COLOR.accent, underline: { color: COLOR.accent } } },
    footnoteText: { run: { size: halfPoints(TYPE.small), color: COLOR.muted }, paragraph: { spacing: { after: 40, line: 240, lineRule: LineRuleType.AUTO } } },
  },
  paragraphStyles: [
    plain("Subtitle", "Subtitle", TYPE.subtitle, COLOR.muted, 4),
    plain("Byline", "Byline", 10, COLOR.muted, 0),
    { ...plain("Quote", "Quote", TYPE.body, COLOR.muted, SPACE.paragraph), run: { color: COLOR.muted } },
    { ...plain("Code", "Code", TYPE.code, COLOR.ink, SPACE.block, "Code"), run: { font: MONO, size: halfPoints(TYPE.code), noProof: true } },
    plain("Source", "Source", 10, COLOR.ink, 6, "Source"),
  ],
};

const THEME = {
  name: "Mitra",
  colors: {
    dark1: COLOR.ink, light1: COLOR.page, dark2: COLOR.muted, light2: COLOR.wash,
    accent1: CHART_COLORS[0], accent2: CHART_COLORS[1], accent3: CHART_COLORS[2], accent4: CHART_COLORS[3], accent5: CHART_COLORS[4], accent6: CHART_COLORS[5],
    hyperlink: COLOR.accent, followedHyperlink: COLOR.muted,
  },
  fonts: { headings: OFFICE_FONT.body, body: OFFICE_FONT.body },
};

const hairline = (color: string = COLOR.line, size = 4, space = 0) => ({ style: BorderStyle.SINGLE, color, size, space });
const NO_LINE = { style: BorderStyle.NONE, size: 0, color: "auto" };

function titleBlock({ title, subtitle, byline }: PreparedDocument): Paragraph[] {
  const lines = [new Paragraph({ style: "Title", children: [new TextRun(title)] })];
  if (subtitle) lines.push(new Paragraph({ style: "Subtitle", keepNext: true, children: [new TextRun(subtitle)] }));
  if (byline) lines.push(new Paragraph({ style: "Byline", keepNext: true, children: [new TextRun(byline)] }));
  lines.push(new Paragraph({ border: { bottom: hairline() }, spacing: { before: 0, after: twips(16), line: twips(8), lineRule: LineRuleType.EXACT }, children: [] }));
  return lines;
}

function pageFooter(): Footer {
  const look = { size: halfPoints(TYPE.small), color: COLOR.muted };
  return new Footer({
    children: [
      new Paragraph({
        tabStops: [{ type: TabStopType.RIGHT, position: twips(TEXT_WIDTH) }],
        spacing: { after: 0 },
        children: [new TextRun({ ...look, text: FOOTER_NOTE }), new TextRun({ ...look, children: [new Tab(), "Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES] })],
      }),
    ],
  });
}

/* ------------------------------------------------------------------ blocks */

/** Where a block stands: how far lists and quotes around it move it in. */
interface Place {
  indent: number;
  quoted: boolean;
  /** Nesting depth of the list, or -1 outside lists. */
  list: number;
}

const TOP: Place = { indent: 0, quoted: false, list: -1 };

type Marker = NonNullable<Exclude<IParagraphOptions["numbering"], false>>;

class DocxWriter {
  private readonly lists = new Map<string, NumberingDefinition>();
  private listCount = 0;
  private inFootnote = false;

  blocks(blocks: Block[], place: Place = TOP): Array<Paragraph | Table> {
    return blocks.flatMap((block) => this.block(block, place));
  }

  numbering(): NumberingDefinition[] {
    return [...this.lists.values()];
  }

  /** Word allows only paragraphs in footnotes, and no footnotes about footnotes. */
  footnote(blocks: Block[]): Paragraph[] {
    this.inFootnote = true;
    const paragraphs = blocks.flatMap(paragraphsIn).map((runs) => new Paragraph({ style: "FootnoteText", children: this.runs(runs) }));
    this.inFootnote = false;
    return paragraphs.length ? paragraphs : [new Paragraph({ style: "FootnoteText", children: [] })];
  }

  sources({ references, labels }: PreparedDocument): Paragraph[] {
    if (!references.length) return [];
    return [new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(labels.sources)] }), ...references.map((reference) => this.source(reference))];
  }

  private source({ id, title, href, detail }: Reference): Paragraph {
    const small = { size: halfPoints(TYPE.small), color: COLOR.muted };
    const number = new Bookmark({ id: bookmark(id), children: [new TextRun({ text: `[${id}]`, color: COLOR.accent })] });
    const children: ParagraphChild[] = [number, new TextRun({ children: [new Tab()] })];
    children.push(href ? new ExternalHyperlink({ link: href, children: [new TextRun({ text: title, style: "Hyperlink" })] }) : new TextRun(title));
    if (href) children.push(new TextRun({ break: 1 }), new ExternalHyperlink({ link: href, children: [new TextRun({ ...small, text: displayUrl(href) })] }));
    if (detail) children.push(new TextRun({ ...small, text: detail, break: 1 }));
    return new Paragraph({ style: "Source", keepLines: true, indent: { left: twips(27), hanging: twips(27) }, tabStops: [{ type: TabStopType.LEFT, position: twips(27) }], children });
  }

  private block(block: Block, place: Place): Array<Paragraph | Table> {
    switch (block.type) {
      case "heading":
        return [this.paragraph(block.runs, place, { heading: HEADINGS[Math.min(6, block.level) - 1] })];
      case "paragraph":
        return [this.paragraph(block.runs, place, place.quoted ? { style: "Quote" } : {})];
      case "quote":
        return this.blocks(block.blocks, { ...place, indent: place.indent + SPACE.indent, quoted: true });
      case "rule":
        return [new Paragraph({ border: { bottom: hairline() }, spacing: { before: twips(4), after: twips(SPACE.block + 4) }, children: [] })];
      case "code":
        return [codeParagraph(block.text, place)];
      case "table":
        return this.table(block, place);
      case "list":
        return this.list(block, place);
    }
  }

  private paragraph(runs: Run[], place: Place, options: Partial<IParagraphOptions> = {}): Paragraph {
    return new Paragraph({ ...position(place), ...options, children: this.runs(runs) });
  }

  private list(list: Extract<Block, { type: "list" }>, place: Place): Array<Paragraph | Table> {
    const inside = { ...place, indent: place.indent + SPACE.indent, list: place.list + 1 };
    const instance = (this.listCount += 1);
    const last = list.items.length - 1;
    return list.items.flatMap((item, index) => {
      const [first, ...rest] = item.blocks;
      const numbering = { reference: this.reference(list, item.checked), level: Math.min(8, inside.list), instance };
      // Only the end of the whole list gets the space of a paragraph.
      const close = index < last || rest.length > 0 || place.list >= 0;
      const start = first?.type === "paragraph" ? [this.item(first.runs, inside, numbering, close)] : [this.item([], inside, numbering, true), ...(first ? this.block(first, inside) : [])];
      return [...start, ...this.blocks(rest, inside)];
    });
  }

  private item(runs: Run[], place: Place, numbering: Marker, close: boolean): Paragraph {
    const base = position(place);
    return new Paragraph({
      ...base,
      numbering,
      indent: { left: twips(place.indent), hanging: twips(SPACE.indent) },
      spacing: { after: twips(close ? SPACE.listItem : SPACE.paragraph) },
      children: this.runs(runs),
    });
  }

  private reference(list: Extract<Block, { type: "list" }>, checked: boolean | null): string {
    const name = checked !== null ? (checked ? "done" : "open") : list.ordered ? `numbers-${list.start}` : "bullets";
    if (!this.lists.has(name)) this.lists.set(name, { reference: name, levels: levels(name, list.start) });
    return name;
  }

  private table({ align, header, rows }: Extract<Block, { type: "table" }>, place: Place): Array<Paragraph | Table> {
    const available = TEXT_WIDTH - place.indent;
    const { size, widths } = fitTable((points) => needs([header, ...rows], points), available, TYPE.table);
    const columnWidths = widths.map(twips);
    const row = (cells: Run[][], isHeader: boolean) =>
      new TableRow({
        tableHeader: isHeader,
        cantSplit: true,
        children: cells.map((runs, index) => this.cell(runs, { size, isHeader, width: columnWidths[index]!, align: align[index]! })),
      });
    return [
      new Table({
        width: { size: columnWidths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
        indent: { size: twips(place.indent), type: WidthType.DXA },
        columnWidths,
        layout: TableLayoutType.FIXED,
        borders: { top: NO_LINE, left: NO_LINE, right: NO_LINE, insideVertical: NO_LINE, insideHorizontal: hairline(), bottom: hairline() },
        rows: [row(header, true), ...rows.map((cells) => row(cells, false))],
      }),
      // Tables have no space below them, and Word joins two tables that touch.
      new Paragraph({ spacing: { before: 0, after: 0, line: twips(SPACE.block), lineRule: LineRuleType.EXACT }, children: [] }),
    ];
  }

  private cell(runs: Run[], look: { size: number; isHeader: boolean; width: number; align: Align }): TableCell {
    const { size, isHeader, width, align } = look;
    return new TableCell({
      width: { size: width, type: WidthType.DXA },
      margins: { top: twips(4), bottom: twips(4), left: twips(CELL_MARGIN), right: twips(CELL_MARGIN) },
      ...(isHeader && { shading: { type: ShadingType.CLEAR, fill: COLOR.wash, color: "auto" }, borders: { bottom: hairline(COLOR.ink, 8) } }),
      children: [
        new Paragraph({
          alignment: { left: AlignmentType.LEFT, right: AlignmentType.RIGHT, center: AlignmentType.CENTER }[align],
          keepNext: isHeader,
          spacing: { after: 0, line: 252, lineRule: LineRuleType.AUTO },
          children: this.runs(isHeader ? runs.map((run) => ({ ...run, bold: true })) : runs, { size: halfPoints(size) }),
        }),
      ],
    });
  }

  /* ------------------------------------------------------------- inline */

  private runs(runs: Run[], look: Partial<IRunOptions> = {}): ParagraphChild[] {
    return groupRuns(runs, "href").flatMap(({ value, runs: linked }) => {
      if (!value) return linked.map((run) => this.run(run, look));
      return [new ExternalHyperlink({ link: value, children: linked.map((run) => this.run(run, { ...look, style: "Hyperlink" })) })];
    });
  }

  private run(run: Run, look: Partial<IRunOptions>): ParagraphChild {
    if (run.text === "\n") return new TextRun({ break: 1 });
    if (run.note) return this.inFootnote ? new TextRun({ text: run.text, superScript: true }) : new FootnoteReferenceRun(run.note);
    const style: Partial<IRunOptions> = { ...look, bold: run.bold, italics: run.italic, strike: run.strike };
    if (run.citation !== undefined) {
      return new InternalHyperlink({ anchor: bookmark(run.citation), children: [new TextRun({ ...style, text: run.text, color: COLOR.accent, size: halfPoints(TYPE.small) })] });
    }
    if (!run.code) return new TextRun({ ...style, text: run.text });
    const size = Math.round((typeof look.size === "number" ? look.size : halfPoints(TYPE.body)) * 0.92);
    return new TextRun({ ...style, text: run.text, font: MONO, size, noProof: true, shading: { type: ShadingType.CLEAR, fill: "F5F5F4", color: "auto" } });
  }
}

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const CELL_MARGIN = 6;

const bookmark = (id: number) => `source_${id}`;

function position({ indent, quoted, list }: Place): Partial<IParagraphOptions> {
  return {
    ...(indent && { indent: { left: twips(indent) } }),
    ...(quoted && { border: { left: { style: BorderStyle.SINGLE, color: COLOR.marigold, size: 18, space: 10 } } }),
    ...(list >= 0 && { spacing: { after: twips(SPACE.listItem) } }),
  };
}

/** One paragraph with line breaks, so that border and background run around the whole block. */
function codeParagraph(text: string, place: Place): Paragraph {
  const edge = hairline(COLOR.line, 4, 6);
  const lines = text.split("\n");
  return new Paragraph({
    style: "Code",
    keepLines: lines.length <= 15,
    indent: { left: twips(place.indent + 7), right: twips(7) },
    border: { top: edge, bottom: edge, left: edge, right: edge },
    shading: { type: ShadingType.CLEAR, fill: COLOR.wash, color: "auto" },
    spacing: { before: twips(6), after: twips(SPACE.block + 4), line: 252, lineRule: LineRuleType.AUTO },
    children: lines.map((line, index) => new TextRun({ text: line, ...(index && { break: 1 }) })),
  });
}

const BULLETS = ["•", "–"];
/** Ticked and empty boxes as Word itself writes them: characters of the Wingdings font. */
const BOXES: Record<string, string> = { done: "\uf0fe", open: "\uf0a8" };

function levels(name: string, start: number): NumberingDefinition["levels"] {
  return Array.from({ length: 9 }, (_, level) => {
    const box = BOXES[name];
    const marker = box
      ? { format: LevelFormat.BULLET, text: box, font: "Wingdings" }
      : name === "bullets"
        ? { format: LevelFormat.BULLET, text: BULLETS[level % BULLETS.length]!, font: OFFICE_FONT.body }
        : { format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3]!, text: `%${level + 1}.`, font: OFFICE_FONT.body };
    return {
      level,
      format: marker.format,
      text: marker.text,
      start,
      alignment: AlignmentType.LEFT,
      style: { run: { color: COLOR.accent, font: marker.font }, paragraph: { indent: { left: twips(SPACE.indent * (level + 1)), hanging: twips(SPACE.indent) } } },
    };
  });
}

/** How much room each column of a table needs, in points. */
function needs(rows: Run[][][], size: number) {
  return (rows[0] ?? []).map((_, column) => {
    const texts = rows.map((row, index) => ({ text: runsText(row[column] ?? []), bold: index === 0 }));
    const widest = (pick: (text: string) => string[]) => Math.max(0, ...texts.flatMap(({ text, bold }) => pick(text).map((part) => textWidth(part, bold)))) * size;
    const padding = 2 * CELL_MARGIN + 2;
    return { least: Math.min(TEXT_WIDTH / 2, widest((text) => text.split(/\s+/))) + padding, natural: widest((text) => text.split("\n")) + padding };
  });
}

/** The text of a block as separate paragraphs, for places that cannot hold lists or tables. */
function paragraphsIn(block: Block): Run[][] {
  switch (block.type) {
    case "heading":
    case "paragraph":
      return [block.runs];
    case "quote":
      return block.blocks.flatMap(paragraphsIn);
    case "list":
      return block.items.flatMap((item) => item.blocks.flatMap(paragraphsIn));
    case "code":
      return block.text.split("\n").map((text) => [{ text, code: true }]);
    case "table":
      return [block.header, ...block.rows].map((row) => row.flatMap((cell, index) => (index ? [{ text: " · " }, ...cell] : cell)));
    case "rule":
      return [];
  }
}
