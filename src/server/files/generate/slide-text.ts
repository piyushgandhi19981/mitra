import type PptxGenJS from "pptxgenjs";
import type { Run } from "./markdown";
import { itemGap } from "./slide-plan";
import { displayUrl, type Reference } from "./text";
import { COLOR, OFFICE_FONT } from "./theme";

/** Text of slides in the form the slide library wants it. Slides are measured in inches, type in points. */

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const SLIDE = { width: 13.333, height: 7.5, margin: 0.75 } as const;
/** Everything between the title and the footer. */
export const FULL: Area = { x: SLIDE.margin, y: 1.8, w: SLIDE.width - 2 * SLIDE.margin, h: 4.85 };

export const points = (inch: number): number => inch * 72;
export const inches = (point: number): number => point / 72;

type TextProps = PptxGenJS.TextProps;

export class SlideText {
  /** Distance between a bullet and its text, in points. */
  readonly indent = 18;

  constructor(private readonly links: ReadonlyMap<number, string | null>) {}

  /** The library changes the options it is given, so every text needs its own. */
  box(area: Area, objectName: string): PptxGenJS.TextPropsOptions {
    return { ...area, objectName, margin: 0, isTextBox: true, valign: "top", align: "left", fontFace: OFFICE_FONT.body, color: COLOR.ink };
  }

  list(items: Run[][], size: number): TextProps[] {
    return items.flatMap((runs, index) =>
      this.paragraph(runs, size, { bullet: { characterCode: "2022", indent: this.indent }, paraSpaceAfter: itemGap(size) }, index === items.length - 1),
    );
  }

  /** Settings of a paragraph belong to its first run, and its last run ends the line. */
  paragraph(runs: Run[], size: number, settings: PptxGenJS.TextPropsOptions, isLast: boolean): TextProps[] {
    return runs.map((run, index) => ({
      text: run.text === "\n" ? " " : run.text,
      options: { ...this.look(run, size), ...(index === 0 && settings), ...(index === runs.length - 1 && !isLast && { breakLine: true }) },
    }));
  }

  /** The number, the title and, on a second line, where to find the source. */
  source({ id, title, href, detail }: Reference, isLast: boolean): TextProps[] {
    const site = href ? displayUrl(href, 60).split("/")[0]! : "";
    const more = [site, detail].filter(Boolean).join(" · ");
    const settings = { bullet: { type: "number" as const, style: "arabicPeriod" as const, numberStartAt: Math.max(1, id), indent: 30 }, paraSpaceAfter: 9 };
    const name = { text: title, options: { ...this.look({ text: title, ...(href && { href }) }, 14), ...settings, ...(!more && !isLast && { breakLine: true }) } };
    if (!more) return [name];
    return [name, { text: more, options: { ...this.look({ text: more }, 11), color: COLOR.muted, softBreakBefore: true, ...(!isLast && { breakLine: true }) } }];
  }

  look(run: Run, size: number): PptxGenJS.TextPropsOptions {
    const href = run.citation === undefined ? run.href : this.links.get(run.citation);
    const isCitation = run.citation !== undefined;
    return {
      fontFace: run.code ? OFFICE_FONT.mono : OFFICE_FONT.body,
      fontSize: isCitation ? Math.max(10, Math.round(size * 0.75)) : size,
      color: isCitation || href ? COLOR.accent : COLOR.ink,
      ...(run.bold && { bold: true }),
      ...(run.italic && { italic: true }),
      ...(run.strike && { strike: "sngStrike" as const }),
      ...(href && { hyperlink: { url: href } }),
    };
  }
}
