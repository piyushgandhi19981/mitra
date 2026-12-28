import PDFDocument from "pdfkit";
import { runsText, type PreparedDocument } from "./document-model";
import type { Block, ListItem, Run } from "./markdown";
import { nameGlyphs, registerFonts } from "./pdf-fonts";
import { avoidLoneLines, keepTogether, paginate, type Frame, type PlacedRow, type Row } from "./pdf-pages";
import { baselineIn, tableRows } from "./pdf-table";
import { pdfSize, TextSetter, type Line, type TextLook } from "./pdf-text";
import { displayUrl, type Reference } from "./text";
import { COLOR, FOOTER_NOTE, headingSize, PAGE, SPACE, TYPE } from "./theme";

/** Writes the document as a PDF with embedded fonts, clickable sources and bookmarks. */
export async function writePdf(document: PreparedDocument): Promise<Buffer> {
  const doc = new PDFDocument({
    size: [PAGE.width, PAGE.height],
    margin: 0,
    autoFirstPage: false,
    // An empty name keeps PDFKit from loading Helvetica, which is never used.
    font: "",
    pdfVersion: "1.7",
    lang: document.hindi ? "hi" : "en",
    displayTitle: true,
    info: { Title: document.title, Creator: "Mitra", Producer: "Mitra" },
  });
  const finished = collect(doc);
  await registerFonts(doc);
  const setter = new TextSetter(doc);
  const pages = paginate(new Composer(doc, setter).compose(document), TEXT.height);
  const outline = new Outline(doc);
  pages.forEach((page, index) => {
    doc.addPage();
    paint(doc, page);
    if (pages.length > 2) outline.add(page);
    paintFooter(setter, index + 1, pages.length);
  });
  nameGlyphs(doc);
  doc.end();
  return finished;
}

/** The part of the page that holds text. */
const TEXT = { left: SPACE.margin, top: SPACE.margin, width: PAGE.width - 2 * SPACE.margin, height: PAGE.height - 2 * SPACE.margin };

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

/* ------------------------------------------------------------------- pages */

function paint(doc: PDFKit.PDFDocument, page: PlacedRow[]): void {
  const spans = new Map<Frame, { from: number; to: number }>();
  for (const { row, top } of page) {
    for (const frame of row.frames) spans.set(frame, { from: spans.get(frame)?.from ?? top, to: top + row.height });
  }
  for (const [{ x, width, fill, border, outset = 0 }, { from, to }] of spans) {
    doc.roundedRect(x, TEXT.top + from - outset, width, to - from + 2 * outset, border ? 3 : 0);
    if (border) doc.lineWidth(0.6).fillAndStroke(`#${fill}`, `#${border}`);
    else doc.fill(`#${fill}`);
  }
  for (const { row, top } of page) row.draw(TEXT.top + top);
}

function paintFooter(setter: TextSetter, page: number, total: number): void {
  const look = { size: pdfSize(TYPE.small), color: COLOR.muted };
  const baseline = PAGE.height - 36;
  const line = (text: string) => setter.wrap([{ text }], look, TEXT.width)[0]!;
  const count = line(`Page ${page} of ${total}`);
  setter.draw(line(FOOTER_NOTE), TEXT.left, baseline);
  setter.draw(count, TEXT.left + TEXT.width - count.width, baseline);
}

/** A row that starts a section and gets a bookmark. */
interface HeadingRow extends Row {
  bookmark: { title: string; level: number };
}

class Outline {
  private readonly open: Array<{ level: number; item: PDFKit.PDFOutline }> = [];

  constructor(private readonly doc: PDFKit.PDFDocument) {}

  /** Has to be called while the page is the current one. */
  add(page: PlacedRow[]): void {
    for (const { row, top } of page) {
      if (!("bookmark" in row)) continue;
      const { title, level } = (row as HeadingRow).bookmark;
      while (this.open.length && this.open.at(-1)!.level >= level) this.open.pop();
      const parent = this.open.at(-1)?.item ?? this.doc.outline;
      // PDFKit counts "left" from the right edge of the page.
      const position = { expanded: true, top: TEXT.top + top - 6, left: PAGE.width };
      this.open.push({ level, item: parent.addItem(title, position) });
    }
  }
}

/* ------------------------------------------------------------------ blocks */

/** Where a block stands and what the lists and quotes around it do to it. */
interface Place {
  x: number;
  width: number;
  frames: Frame[];
  color: string;
  /** Nesting depth of the list, or -1 outside lists. */
  list: number;
}

const TOP: Place = { x: TEXT.left, width: TEXT.width, frames: [], color: COLOR.ink, list: -1 };

interface LineLook extends TextLook {
  /** Line height as a multiple of the type size. */
  leading: number;
}

const BODY = { size: pdfSize(TYPE.body), leading: 1.5 };
const SMALL = { size: pdfSize(TYPE.small), leading: 1.45, color: COLOR.muted };
const CODE = { size: pdfSize(TYPE.code), leading: 1.45, color: COLOR.ink };

const DEVANAGARI = /[\u0900-\u097f]/;
/** Vowel signs above and below the letters need more room. */
const lineHeight = (runs: Run[], size: number, leading: number): number => size * leading * (DEVANAGARI.test(runsText(runs)) ? 1.1 : 1);

/** Turns the blocks of a document into the rows that fill its pages. */
class Composer {
  private readonly rows: Row[] = [];
  /** Space the last block wants below it. */
  private below = 0;

  constructor(
    private readonly doc: PDFKit.PDFDocument,
    private readonly setter: TextSetter,
  ) {}

  compose(document: PreparedDocument): Row[] {
    this.titleBlock(document);
    this.blocks(document.blocks, TOP);
    if (document.notes.length) this.notes(document);
    if (document.references.length) this.sources(document);
    return this.rows;
  }

  private add(rows: Row[], above: number, below: number): void {
    if (!rows.length) return;
    rows[0] = { ...rows[0]!, gap: this.below + above };
    for (const row of rows) this.rows.push(row);
    this.below = below;
  }

  private textRows(runs: Run[], { leading, ...look }: LineLook, { x, width, frames }: Place): Row[] {
    const height = lineHeight(runs, look.size, leading);
    return this.lineRows(this.setter.wrap(runs, look, width), height, look.size, x, frames);
  }

  private lineRows(lines: Line[], height: number, size: number, x: number, frames: Frame[]): Row[] {
    return lines.map((line) => ({ height, gap: 0, keep: false, frames, draw: (top) => this.setter.draw(line, x, top + baselineIn(height, size)) }));
  }

  private titleBlock({ title, subtitle, byline }: PreparedDocument): void {
    const line = (text: string, points: number, leading: number, color: string, bold = false) =>
      keepTogether(this.textRows([{ text }], { size: pdfSize(points), leading, color, bold }, TOP), true);
    this.add(line(title, TYPE.title, 1.25, COLOR.ink, true), 0, 5);
    if (subtitle) this.add(line(subtitle, TYPE.subtitle, 1.4, COLOR.muted), 0, 4);
    if (byline) this.add(line(byline, 10, 1.4, COLOR.muted), 0, 0);
    this.add([this.rule()], 12, SPACE.paragraph + 8);
  }

  private rule(): Row {
    return { height: 0.6, gap: 0, keep: false, frames: [], draw: (top) => this.setter.rule(TEXT.left, top, TEXT.width, { color: COLOR.line, width: 0.6 }) };
  }

  private blocks(blocks: Block[], place: Place): void {
    for (const block of blocks) this.block(block, place);
  }

  private block(block: Block, place: Place): void {
    switch (block.type) {
      case "heading":
        return this.heading(block.runs, block.level, place);
      case "paragraph":
        return this.add(avoidLoneLines(this.textRows(block.runs, { ...BODY, color: place.color }, place)), 0, place.list < 0 ? SPACE.paragraph : SPACE.listItem);
      case "quote":
        return this.quote(block.blocks, place);
      case "code":
        return this.code(block.text, place);
      case "table":
        return this.add(tableRows(this.setter, block, place, (runs, size) => lineHeight(runs, size, 1.42)), 2, SPACE.block + 4);
      case "rule":
        return this.add([this.rule()], 6, SPACE.block + 4);
      case "list":
        return this.list(block, place);
    }
  }

  private heading(runs: Run[], level: number, place: Place): void {
    const color = level === 3 ? COLOR.accent : COLOR.ink;
    const rows = keepTogether(this.textRows(runs, { size: pdfSize(headingSize(level)), leading: 1.3, color, bold: true }, place), true);
    if (rows[0]) rows[0] = { ...rows[0], bookmark: { title: runsText(runs).replace(/\s+/g, " ").trim(), level } } as HeadingRow;
    this.add(rows, SPACE.beforeHeading[level - 1] ?? 10, SPACE.afterHeading[level - 1] ?? 3);
  }

  private quote(blocks: Block[], place: Place): void {
    const bar = { x: place.x + 1, width: 2.25, fill: COLOR.marigold };
    this.blocks(blocks, { ...place, x: place.x + SPACE.indent, width: place.width - SPACE.indent, frames: [...place.frames, bar], color: COLOR.muted });
  }

  private code(text: string, place: Place): void {
    const frame = { x: place.x, width: place.width, fill: COLOR.wash, border: COLOR.line, outset: 7 };
    const { leading, ...look } = CODE;
    const lines = this.setter.wrapCode(text, look, place.width - 20);
    const rows = this.lineRows(lines, lineHeight([{ text }], look.size, leading), look.size, place.x + 10, [...place.frames, frame]);
    this.add(rows.length <= SHORT_CODE ? keepTogether(rows) : avoidLoneLines(rows), frame.outset, SPACE.block + frame.outset);
  }

  /* -------------------------------------------------------------- lists */

  private list({ ordered, start, items }: Extract<Block, { type: "list" }>, place: Place): void {
    const depth = place.list + 1;
    const markers = items.map((item, index) => this.marker(item, ordered ? number(start + index, depth) : BULLETS[depth % BULLETS.length]!));
    this.items(items.map((item, index) => ({ marker: markers[index]!, blocks: item.blocks })), { ...place, list: depth });
    if (place.list < 0) this.below = Math.max(this.below, SPACE.paragraph);
  }

  private marker({ checked }: ListItem, text: string): Line {
    const look = { size: checked === null ? BODY.size : BODY.size * 1.15, color: COLOR.accent };
    return this.setter.wrap([{ text: checked === null ? text : checked ? "☑" : "☐" }], look, TEXT.width)[0]!;
  }

  /** Blocks that each have a marker to their left. All start at the same place, however wide the markers are. */
  private items(items: Array<{ marker: Line; blocks: Block[]; name?: string }>, place: Place): void {
    const indent = items.reduce<number>((most, { marker }) => Math.max(most, marker.width + 6), SPACE.indent);
    const inside = { ...place, x: place.x + indent, width: Math.max(40, place.width - indent) };
    for (const { marker, blocks, name } of items) {
      const from = this.rows.length;
      const [first] = blocks;
      // The marker needs a line of text next to it, even when the item starts with a table or is empty.
      if (!first || !("runs" in first)) this.add([this.blankRow(inside)], 0, 0);
      this.blocks(blocks, inside);
      this.decorate(from, (top, height) => {
        this.setter.draw(marker, place.x, top + baselineIn(height, BODY.size));
        if (name) this.anchor(name, top);
      });
    }
  }

  private blankRow({ frames }: Place): Row {
    return { height: BODY.size * BODY.leading, gap: 0, keep: true, frames, draw: () => undefined };
  }

  private decorate(index: number, draw: (top: number, height: number) => void): void {
    const row = this.rows[index];
    if (!row) return;
    this.rows[index] = {
      ...row,
      draw: (top) => {
        draw(top, row.height);
        row.draw(top);
      },
    };
  }

  private anchor(name: string, top: number): void {
    this.doc.addNamedDestination(name, "XYZ", null, top - 8, null);
  }

  /* -------------------------------------------------- notes and sources */

  private notes({ notes, labels }: PreparedDocument): void {
    this.heading([{ text: labels.notes }], 1, TOP);
    this.items(notes.map((blocks, index) => ({ marker: this.marker({ checked: null, blocks }, `${index + 1}.`), blocks, name: `note-${index + 1}` })), { ...TOP, list: 0 });
  }

  private sources({ references, labels }: PreparedDocument): void {
    this.heading([{ text: labels.sources }], 1, TOP);
    const look = { ...BODY, size: pdfSize(10), color: COLOR.accent };
    const markers = references.map(({ id }) => this.setter.wrap([{ text: `[${id}]` }], look, TEXT.width)[0]!);
    const indent = markers.reduce((most, marker) => Math.max(most, marker.width + 8), 27);
    const place = { ...TOP, x: TOP.x + indent, width: TOP.width - indent };
    references.forEach((reference, index) => {
      const from = this.rows.length;
      this.add(keepTogether(this.sourceRows(reference, place)), 0, 7);
      this.decorate(from, (top, height) => {
        this.setter.draw(markers[index]!, TOP.x, top + baselineIn(height, look.size));
        this.anchor(`source-${reference.id}`, top);
      });
    });
  }

  private sourceRows({ title, href, detail }: Reference, place: Place): Row[] {
    const link = href ? { href } : {};
    const rows = this.textRows([{ text: title, ...link }], { ...BODY, size: pdfSize(10), color: COLOR.ink }, place);
    if (href) rows.push(...this.textRows([{ text: displayUrl(href), ...link }], { ...SMALL, quietLinks: true }, place));
    if (detail) rows.push(...this.textRows([{ text: detail }], SMALL, place));
    return rows;
  }
}

/** Code blocks up to this many lines are not split between two pages. */
const SHORT_CODE = 15;

const BULLETS = ["•", "–"];

/** 1. 2. 3., then a. b. c., then i. ii. iii., as in the Word version. */
function number(value: number, depth: number): string {
  if (depth % 3 === 1 && value >= 1 && value <= 26) return `${String.fromCharCode(96 + value)}.`;
  if (depth % 3 === 2 && value >= 1 && value <= 20) return `${ROMAN[value - 1]!}.`;
  return `${value}.`;
}

const ROMAN = "i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx".split(" ");
