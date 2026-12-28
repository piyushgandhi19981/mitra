import type { Run } from "./markdown";
import { FontPicker, type FontName } from "./pdf-fonts";
import { COLOR } from "./theme";

/** Breaks styled text into lines and draws them. Everything is measured with the real fonts. */

/** The fonts of PDF files run larger than the Office fonts the sizes in `theme.ts` were chosen for. */
export const pdfSize = (points: number): number => points * 0.92;

export interface TextLook {
  size: number;
  color: string;
  bold?: boolean;
  /** Links look like the text around them instead of being coloured and underlined. */
  quietLinks?: boolean;
}

interface PieceStyle {
  font: FontName;
  size: number;
  color: string;
  slanted: boolean;
  /** Points above the baseline. */
  rise: number;
  strike: boolean;
  underline: boolean;
  boxed: boolean;
  /** A web address, or "#name" for a place in this document. */
  target: string | null;
}

/** Text that is drawn in one go. */
interface Piece {
  text: string;
  width: number;
  style: PieceStyle;
}

/** A line, or a word while a line is being filled. */
export interface Line {
  pieces: Piece[];
  width: number;
}

type Token = { type: "word"; word: Line } | { type: "space"; pieces: Piece[] } | { type: "break" };

const SPACES = " \\t\\u2000-\\u2006\\u2008-\\u200a\\u3000";
const PARTS = new RegExp(`[${SPACES}]+|[^${SPACES}]+`, "g");
const IS_SPACE = new RegExp(`^[${SPACES}]`);
/** Long compounds and addresses may also be broken after a hyphen, a dash or a slash. */
const JOINT = /(?<=\p{L}[-/])(?=\p{L})|(?<=—)/u;
const TOLERANCE = 0.01;

const GRAPHEMES = new Intl.Segmenter("hi", { granularity: "grapheme" });

export class TextSetter {
  private readonly fonts: FontPicker;

  constructor(private readonly doc: PDFKit.PDFDocument) {
    this.fonts = new FontPicker(doc);
  }

  wrap(runs: Run[], look: TextLook, width: number): Line[] {
    return fill(this.tokens(runs, look, false), width, (word) => this.cut(word, width));
  }

  /** Code keeps every space, and is only broken where a line is too long. */
  wrapCode(text: string, look: TextLook, width: number): Line[] {
    return text.split("\n").flatMap((line) => {
      const lines = fill(this.tokens([{ text: line, code: true }], look, true), width, (word) => this.cut(word, width));
      return lines.length ? lines : [{ pieces: [], width: 0 }];
    });
  }

  /** Width of the longest word and of the longest line, for sharing the width of a table. */
  extent(runs: Run[], look: TextLook): { least: number; natural: number } {
    const extent = { least: 0, natural: 0 };
    let line = 0;
    for (const token of this.tokens(runs, look, false)) {
      if (token.type === "break") line = 0;
      else if (token.type === "space") line += widthOf(token.pieces);
      else {
        line += token.word.width;
        extent.least = Math.max(extent.least, token.word.width);
      }
      extent.natural = Math.max(extent.natural, line);
    }
    return extent;
  }

  draw(line: Line, x: number, baseline: number): void {
    let left = x;
    for (let index = 0; index < line.pieces.length;) {
      const { target } = line.pieces[index]!.style;
      const start = left;
      let size = 0;
      for (; index < line.pieces.length && line.pieces[index]!.style.target === target; index += 1) {
        const piece = line.pieces[index]!;
        this.drawPiece(piece, left, baseline);
        left += piece.width;
        size = Math.max(size, piece.style.size);
      }
      if (target) this.link(target, start, baseline - size, left - start, size * 1.3);
    }
  }

  private link(target: string, x: number, y: number, width: number, height: number): void {
    if (target.startsWith("#")) this.doc.goTo(x, y, width, height, target.slice(1));
    else this.doc.link(x, y, width, height, target);
  }

  private drawPiece({ text, width, style }: Piece, x: number, baseline: number): void {
    const { doc } = this;
    const { font, size, color, slanted, rise, strike, underline, boxed } = style;
    if (boxed) doc.roundedRect(x - 1.5, baseline - size * 0.98, width + 3, size * 1.32, 2).fill(BOX);
    doc.font(font).fontSize(size).fillColor(`#${color}`);
    // Shaped Hindi is stored in the order it is drawn. The real text goes next to it for searching, copying and reading aloud.
    const shaped = font === "hindi" || font === "hindiBold";
    if (shaped) doc.markContent("Span", { actual: text, lang: "hi" });
    doc.text(text, x, baseline - rise, { lineBreak: false, baseline: "alphabetic", oblique: slanted ? 12 : false });
    if (shaped) {
      // Some readers place the real text by the coordinates and the font in force at its end mark, so both are set again.
      const { _font, addContent } = doc as unknown as { _font: { id: string }; addContent(content: string): void };
      doc.save().transform(1, 0, 0, -1, 0, doc.page.height);
      addContent.call(doc, `/${_font.id} ${size} Tf`);
      doc.endMarkedContent();
      doc.restore();
    }
    if (underline) this.rule(x, baseline + size * 0.16, width, { color, width: 0.6 });
    if (strike) this.rule(x, baseline - size * 0.28, width, { color, width: 0.6 });
  }

  rule(x: number, y: number, length: number, { color, width }: { color: string; width: number }): void {
    this.doc.moveTo(x, y).lineTo(x + length, y).lineWidth(width).stroke(`#${color}`);
  }

  /** Words, the spaces between them and forced breaks. A line may end between any two tokens. */
  private tokens(runs: Run[], look: TextLook, keepSpaces: boolean): Token[] {
    const tokens: Token[] = [];
    let word: Line | null = null;
    const add = (pieces: Piece[]) => {
      if (!word) tokens.push({ type: "word", word: (word = { pieces: [], width: 0 }) });
      append(word, pieces);
    };
    for (const run of runs) {
      if (run.text === "\n") {
        tokens.push({ type: "break" });
        word = null;
        continue;
      }
      const setPieces = this.pieceMaker(run, look, keepSpaces);
      for (const part of this.fonts.withoutEmoji(run.text).match(PARTS) ?? []) {
        if (IS_SPACE.test(part)) {
          const pieces = setPieces(keepSpaces ? part : " ");
          if (keepSpaces && !tokens.length) add(pieces);
          else tokens.push({ type: "space", pieces });
          word = null;
        } else {
          for (const [index, text] of part.split(JOINT).entries()) {
            if (index) word = null;
            add(setPieces(text));
          }
        }
      }
    }
    return tokens;
  }

  private pieceMaker(run: Run, look: TextLook, isCodeBlock: boolean): (text: string) => Piece[] {
    const style = { ...run, bold: run.bold || look.bold };
    const base = baseStyle(run, look, isCodeBlock);
    // Pieces with the very same style object can be joined again when they end up on one line.
    const styles = new Map<FontName, PieceStyle>();
    return (text) =>
      this.fonts.split(text, style).map((piece) => {
        const { font } = piece;
        if (!styles.has(font)) styles.set(font, { ...base, font, slanted: Boolean(run.italic) && !font.startsWith("sans") });
        const pieceStyle = styles.get(font)!;
        return { text: piece.text, width: this.measure(piece.text, pieceStyle), style: pieceStyle };
      });
  }

  private measure(text: string, { font, size }: PieceStyle): number {
    return this.doc.font(font).fontSize(size).widthOfString(text);
  }

  /** Cuts a word that is wider than a line, but never inside a letter and its marks. */
  private cut(word: Line, width: number): Line[] {
    const parts: Line[] = [];
    let part: Line = { pieces: [], width: 0 };
    for (const { text, style } of word.pieces) {
      for (const { segment } of GRAPHEMES.segment(text)) {
        const piece = { text: segment, width: this.measure(segment, style), style };
        if (part.pieces.length && part.width + piece.width > width) {
          parts.push(part);
          part = { pieces: [], width: 0 };
        }
        append(part, [piece]);
      }
    }
    return [...parts, part];
  }
}

const BOX = "#F5F5F4";

function baseStyle(run: Run, look: TextLook, isCodeBlock: boolean): Omit<PieceStyle, "font" | "slanted"> {
  const plain = { size: look.size, color: look.color, rise: 0, strike: Boolean(run.strike), underline: false, boxed: false, target: null };
  if (run.note) return { ...plain, size: look.size * 0.68, color: COLOR.accent, rise: look.size * 0.34, target: `#note-${run.note}` };
  if (run.citation !== undefined) return { ...plain, size: look.size * 0.86, color: COLOR.accent, target: `#source-${run.citation}` };
  const linked = run.href ? { target: run.href, ...(!look.quietLinks && { color: COLOR.accent, underline: true }) } : {};
  const boxed = Boolean(run.code) && !isCodeBlock;
  return { ...plain, ...linked, boxed, size: boxed ? look.size * 0.92 : look.size };
}

const widthOf = (pieces: Piece[]): number => pieces.reduce((sum, piece) => sum + piece.width, 0);

function append(line: Line, pieces: Piece[]): void {
  for (const piece of pieces) {
    const last = line.pieces.at(-1);
    if (last?.style === piece.style) line.pieces[line.pieces.length - 1] = { ...last, text: last.text + piece.text, width: last.width + piece.width };
    else line.pieces.push(piece);
    line.width += piece.width;
  }
}

function fill(tokens: Token[], width: number, cut: (word: Line) => Line[]): Line[] {
  const lines: Line[] = [];
  let line: Line = { pieces: [], width: 0 };
  let space: Piece[] = [];
  const close = () => {
    lines.push(line);
    line = { pieces: [], width: 0 };
    space = [];
  };
  for (const token of tokens) {
    if (token.type === "break") close();
    else if (token.type === "space") space = token.pieces;
    else {
      const { word } = token;
      if (line.pieces.length && line.width + widthOf(space) + word.width > width + TOLERANCE) close();
      if (line.pieces.length) append(line, space);
      space = [];
      const parts = word.width > width + TOLERANCE ? cut(word) : [word];
      for (const [index, part] of parts.entries()) {
        if (index) close();
        append(line, part.pieces);
      }
    }
  }
  if (line.pieces.length) lines.push(line);
  return lines;
}
