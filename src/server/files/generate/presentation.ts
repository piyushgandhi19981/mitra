import PptxGenJS from "pptxgenjs";
import { cleanLine, cleanText, isHindi, labels, listReferences, type Reference } from "./text";
import type { Run } from "./markdown";
import { textWidth } from "./metrics";
import { drawChart } from "./slide-chart";
import { polishPackage } from "./slide-package";
import { itemGap, largestFit, listHeight, planSlide, splitItems, textHeight, type Part } from "./slide-plan";
import { drawTable } from "./slide-table";
import { FULL, inches, points, SLIDE, SlideText, type Area } from "./slide-text";
import { COLOR, OFFICE_FONT } from "./theme";
import type { PresentationSpec, SlideSpec } from "./types";

/** Turns slide descriptions into a PowerPoint file with native, editable text, tables and charts. */
export async function buildPresentation(spec: PresentationSpec): Promise<Buffer> {
  const deck = new Deck(spec);
  for (const slide of spec.slides ?? []) deck.add(slide);
  deck.addSources();
  return deck.write();
}

/** Sizes in points, largest first. Below the last one the text continues on another slide instead. */
const TITLE_SIZES = [30, 26, 23];
const COVER_SIZES = [46, 40, 34, 28];
const LIST_SIZES = [24, 22, 20, 18, 16, 14];
const CARD_SIZES = [18, 16, 14];
const QUOTE_SIZES = [36, 32, 28, 24, 20];

type Slide = PptxGenJS.Slide;

class Deck {
  private readonly pptx = new PptxGenJS();
  private readonly title: string;
  private readonly hindi: boolean;
  private readonly references: Reference[];
  private readonly text: SlideText;
  private sections = 0;
  /** A single divider needs no number. */
  private readonly numbered: boolean;

  constructor(spec: PresentationSpec) {
    this.numbered = (spec.slides ?? []).filter((slide) => slide.layout === "section").length > 1;
    this.title = cleanLine(spec.title) || "Presentation";
    this.hindi = isHindi([this.title, ...(spec.slides ?? []).flatMap((slide) => [slide.title, ...(slide.bullets ?? [])])].join(" "));
    this.references = listReferences(spec.sources, this.hindi);
    this.text = new SlideText(new Map(this.references.map(({ id, href }) => [id, href])));
    this.pptx.layout = "LAYOUT_WIDE";
    this.pptx.title = this.title;
    this.pptx.author = "Mitra";
    this.pptx.company = "Mitra";
    this.pptx.theme = { headFontFace: OFFICE_FONT.body, bodyFontFace: OFFICE_FONT.body };
    defineLayouts(this.pptx, this.title);
    this.cover(cleanLine(spec.subtitle), cleanLine(spec.author));
  }

  async write(): Promise<Buffer> {
    return polishPackage((await this.pptx.write({ outputType: "nodebuffer" })) as Uint8Array);
  }

  add(spec: SlideSpec): void {
    const title = cleanLine(spec.title).replace(/(?<!\.)\.$/, "") || this.title;
    const groups = planSlide(spec, new Set(this.references.map((reference) => reference.id)));
    const slides: Slide[] = [];
    // A slide with nothing but a title is a divider, whatever its description says.
    if (spec.layout === "section" || !groups.length) slides.push(this.section(title));
    let isFirst = spec.layout !== "section";
    for (const group of groups) {
      for (let rest = group; rest.length;) {
        const slide = this.content(isFirst ? title : `${title} ${this.hindi ? "(जारी)" : "(continued)"}`);
        rest = this.draw(slide, rest);
        slides.push(slide);
        isFirst = false;
      }
    }
    const notes = cleanText(spec.notes).trim();
    if (notes) slides[0]!.addNotes(notes);
  }

  addSources(): void {
    const measure = (references: Reference[]) => references.reduce((sum, reference) => sum + sourceHeight(reference, points(FULL.w)), 0);
    if (!this.references.length) return;
    for (const page of splitItems(this.references, points(FULL.h), measure)) {
      const slide = this.content(labels(this.hindi).sources);
      slide.addText(page.flatMap((reference, index) => this.text.source(reference, index === page.length - 1)), this.text.box(FULL, "Sources"));
    }
  }

  /* ------------------------------------------------------------- slides */

  private cover(subtitle: string, author: string): void {
    const slide = this.pptx.addSlide({ masterName: "Cover" });
    const size = largestFit(COVER_SIZES, points(COVER_TITLE.h), (candidate) => textHeight(this.title, candidate, points(COVER_TITLE.w), true)) ?? COVER_SIZES.at(-1)!;
    slide.addText([{ text: this.title, options: { fontSize: size } }], { placeholder: "title" });
    const line = (text: string, y: number, fontSize: number, color: string) => slide.addText(text, { ...this.text.box({ ...COVER_TITLE, y, h: 1 }, "Text"), fontSize, color });
    if (subtitle) line(subtitle, COVER_TITLE.y + COVER_TITLE.h + 0.2, 20, COLOR.line);
    if (author) line(author, 6.35, 14, COLOR.faint);
  }

  private section(title: string): Slide {
    this.sections += 1;
    const slide = this.pptx.addSlide({ masterName: "Section" });
    const size = largestFit(COVER_SIZES, points(2.4), (candidate) => textHeight(title, candidate, points(10.4), true)) ?? COVER_SIZES.at(-1)!;
    const above = { x: SLIDE.margin, y: 2.1, w: 3, h: 0.9 };
    if (this.numbered) slide.addText(String(this.sections).padStart(2, "0"), { ...this.text.box(above, "Section number"), valign: "bottom", fontSize: 40, bold: true, color: COLOR.marigold });
    else slide.addShape("ellipse", { x: above.x, y: 2.35, w: 0.5, h: 0.5, fill: { color: COLOR.marigold }, objectName: "Disc" });
    slide.addText([{ text: title, options: { fontSize: size } }], { placeholder: "title" });
    return slide;
  }

  private content(title: string): Slide {
    const slide = this.pptx.addSlide({ masterName: "Content" });
    const size = largestFit(TITLE_SIZES, points(1), (candidate) => textHeight(title, candidate, points(FULL.w), true)) ?? TITLE_SIZES.at(-1)!;
    slide.addText([{ text: title, options: { fontSize: size } }], { placeholder: "title" });
    return slide;
  }

  /* -------------------------------------------------------------- parts */

  /** Draws as much as fits and returns what has to go on the next slide. */
  private draw(slide: Slide, parts: Part[]): Part[] {
    const [first, second] = parts;
    if (!first) return [];
    if (first.kind === "bullets" && second?.kind === "chart") return this.bulletsWithChart(slide, first.items, second);
    if (first.kind === "bullets" && second?.kind === "table") return this.bulletsWithTable(slide, first.items, second);
    if (first.kind === "number" && second?.kind === "bullets") {
      this.number(slide, first, { ...FULL, w: 5.4 });
      return this.bullets(slide, second.items, { ...FULL, x: 6.9, w: FULL.x + FULL.w - 6.9, y: FULL.y + 0.45, h: FULL.h - 0.45 });
    }
    switch (first.kind) {
      case "bullets":
        return this.bullets(slide, first.items, { ...FULL, w: 10.6 }, first.size ? [first.size] : LIST_SIZES);
      case "columns":
        return this.columns(slide, first);
      case "quote":
        this.quote(slide, first);
        return [];
      case "number":
        this.number(slide, first, FULL);
        return [];
      case "chart":
        drawChart(slide, first.chart, FULL);
        return [];
      case "table":
        return drawTable(slide, first, FULL, this.text);
    }
  }

  private bullets(slide: Slide, items: Run[][], area: Area, sizes = LIST_SIZES): Part[] {
    const width = points(area.w) - this.text.indent;
    const size = largestFit(sizes, points(area.h), (candidate) => listHeight(items, candidate, width));
    const pages = size ? [items] : splitItems(items, points(area.h), (some) => listHeight(some, SPLIT_SIZE, width));
    const [now = [], ...later] = pages;
    slide.addText(this.text.list(now, size ?? SPLIT_SIZE), this.text.box(area, "Text"));
    return later.length ? [{ kind: "bullets", items: later.flat(), size: SPLIT_SIZE }] : [];
  }

  private bulletsWithChart(slide: Slide, items: Run[][], chart: Extract<Part, { kind: "chart" }>): Part[] {
    const area = { ...FULL, w: 4.3 };
    const fits = listHeight(items, LIST_SIZES.at(-1)!, points(area.w) - this.text.indent) <= points(area.h);
    if (!fits) return [...this.bullets(slide, items, { ...FULL, w: 10.6 }), chart];
    this.bullets(slide, items, area, LIST_SIZES.slice(1));
    drawChart(slide, chart.chart, { ...FULL, x: 5.6, w: FULL.x + FULL.w - 5.6 });
    return [];
  }

  private bulletsWithTable(slide: Slide, items: Run[][], table: Extract<Part, { kind: "table" }>): Part[] {
    const size = 16;
    const height = inches(listHeight(items, size, points(FULL.w) - this.text.indent));
    if (height > FULL.h * 0.4) return [...this.bullets(slide, items, { ...FULL, w: 10.6 }), table];
    this.bullets(slide, items, { ...FULL, h: height + 0.05 }, [size]);
    const top = height + 0.25;
    return drawTable(slide, table, { ...FULL, y: FULL.y + top, h: FULL.h - top }, this.text);
  }

  private columns(slide: Slide, { titles, left, right }: Extract<Part, { kind: "columns" }>): Part[] {
    const gap = 0.4;
    const padding = 0.35;
    const width = (FULL.w - gap) / 2;
    const heading = titles.some(Boolean) ? 0.55 : 0;
    const area = { w: width - 2 * padding, h: FULL.h - 2 * padding - heading };
    const textWidthPoints = points(area.w) - this.text.indent;
    const tallest = (size: number, lists = [left, right]) => Math.max(...lists.map((items) => listHeight(items, size, textWidthPoints)));
    const size = largestFit(CARD_SIZES, points(area.h), tallest) ?? SPLIT_SIZE;
    const pages = [left, right].map((items) => splitItems(items, points(area.h), (some) => listHeight(some, size, textWidthPoints)));
    const now = pages.map(([page = []]) => page);
    const height = Math.min(FULL.h, inches(tallest(size, now) - itemGap(size)) + 2 * padding + heading);
    now.forEach((items, index) => {
      const x = FULL.x + index * (width + gap);
      slide.addShape("roundRect", { x, y: FULL.y, w: width, h: height, rectRadius: 0.06, fill: { color: COLOR.wash }, line: { color: COLOR.line, width: 0.75 }, objectName: `Card ${index + 1}` });
      if (titles[index]) {
        const fontSize = Math.min(18, (18 * points(area.w) * 0.95) / Math.max(1, textWidth(titles[index], true) * 18));
        slide.addText(titles[index], { ...this.text.box({ x: x + padding, y: FULL.y + padding, w: area.w, h: 0.4 }, `Heading ${index + 1}`), fontSize: Math.max(12, fontSize), bold: true });
      }
      if (items.length) slide.addText(this.text.list(items, size), this.text.box({ x: x + padding, y: FULL.y + padding + heading, w: area.w, h: height - 2 * padding - heading }, `Column ${index + 1}`));
    });
    const [restLeft = [], restRight = []] = pages.map(([, ...later]) => later.flat());
    return restLeft.length || restRight.length ? [{ kind: "columns", titles, left: restLeft, right: restRight }] : [];
  }

  private quote(slide: Slide, { text, by }: Extract<Part, { kind: "quote" }>): void {
    const quote = text.replace(/^["“”'‘]+|["“”'’]+$/g, "");
    const area = { x: FULL.x + 1.35, y: FULL.y + 0.35, w: 9.6, h: 3.7 };
    const size = largestFit(QUOTE_SIZES, points(area.h), (candidate) => textHeight(quote, candidate, points(area.w))) ?? QUOTE_SIZES.at(-1)!;
    const height = inches(textHeight(quote, size, points(area.w)));
    slide.addText("“", { ...this.text.box({ x: FULL.x, y: FULL.y, w: 1.2, h: 1.4 }, "Quotation mark"), fontSize: 110, bold: true, color: COLOR.marigold });
    slide.addText(quote, { ...this.text.box({ ...area, h: height + 0.1 }, "Quote"), fontSize: size });
    if (by) slide.addText(by, { ...this.text.box({ ...area, y: area.y + height + 0.3, h: 0.5 }, "Name"), fontSize: 16, color: COLOR.muted });
  }

  private number(slide: Slide, { value, label }: Extract<Part, { kind: "number" }>, area: Area): void {
    const size = Math.floor(Math.min(120, (points(area.w) * 0.95) / textWidth(value, true)));
    const height = inches(size * 1.25);
    const top = area.y + 0.3;
    slide.addText(value, { ...this.text.box({ ...area, y: top, h: height }, "Number"), fontSize: size, bold: true });
    if (label) slide.addText(label, { ...this.text.box({ ...area, w: Math.min(area.w, 8), y: top + height + 0.1, h: 1.9 }, "Label"), fontSize: 22, color: COLOR.muted });
  }
}

/** Lists that need several slides use this size on all of them. */
const SPLIT_SIZE = 16;

const sourceHeight = ({ title, detail, href }: Reference, width: number): number => textHeight(title, 14, width - 30) + (detail || href ? textHeight(detail || "x", 11, width - 30) : 0) + 9;

/** The title stands on the bottom of its box, so the subtitle below it is always at the same distance. */
const COVER_TITLE: Area = { x: SLIDE.margin, y: 2, w: 11.4, h: 2.6 };

/** One layout per kind of slide, so the deck can be restyled in one place. */
function defineLayouts(pptx: PptxGenJS, deckTitle: string): void {
  const title = (area: Area, fontSize: number, color: string, valign: "top" | "bottom" = "top") => ({
    placeholder: { options: { name: "title", type: "title" as const, ...area, margin: 0, align: "left" as const, valign, fontFace: OFFICE_FONT.body, fontSize, bold: true, color }, text: "" },
  });
  const disc = (x: number, y: number, size: number) => ({ text: { text: "", options: { shape: "ellipse" as PptxGenJS.ShapeType, x, y, w: size, h: size, fill: { color: COLOR.marigold } } } });
  const footer = { margin: 0, fontFace: OFFICE_FONT.body, fontSize: 10, color: COLOR.muted };
  const shortTitle = deckTitle.length > 90 ? `${deckTitle.slice(0, 89)}…` : deckTitle;
  pptx.defineSlideMaster({ title: "Cover", background: { color: COLOR.ink }, objects: [disc(SLIDE.margin, 0.75, 1), title(COVER_TITLE, 44, COLOR.page, "bottom")] });
  pptx.defineSlideMaster({ title: "Section", background: { color: COLOR.ink }, objects: [title({ x: SLIDE.margin, y: 3.2, w: 10.4, h: 2.4 }, 44, COLOR.page)] });
  pptx.defineSlideMaster({
    title: "Content",
    background: { color: COLOR.page },
    objects: [
      title({ x: SLIDE.margin, y: 0.6, w: FULL.w, h: 1 }, 30, COLOR.ink),
      disc(SLIDE.margin, 7.0, 0.11),
      { text: { text: shortTitle, options: { ...footer, x: SLIDE.margin + 0.22, y: 6.92, w: 9, h: 0.27, valign: "middle" } } },
    ],
    slideNumber: { ...footer, x: SLIDE.width - SLIDE.margin - 1, y: 6.92, w: 1, h: 0.27, align: "right", valign: "middle" },
  });
}
