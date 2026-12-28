import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The fonts of PDF files. They are embedded, so a PDF looks the same everywhere. No single font has every letter
 * and symbol, which is why the font is chosen character by character.
 */
const FILES = {
  sans: "NotoSans-Regular.ttf",
  sansBold: "NotoSans-SemiBold.ttf",
  sansItalic: "NotoSans-Italic.ttf",
  sansBoldItalic: "NotoSans-SemiBoldItalic.ttf",
  hindi: "NotoSansDevanagari-Regular.ttf",
  hindiBold: "NotoSansDevanagari-SemiBold.ttf",
  mono: "NotoSansMono-Regular.ttf",
  symbols: "NotoSansSymbols-Regular.ttf",
} as const;

export type FontName = keyof typeof FILES;

const NAMES = Object.keys(FILES) as FontName[];

let loading: Promise<Buffer[]> | undefined;

/** Reads the files once and keeps them for the documents that follow. */
function readFonts(): Promise<Buffer[]> {
  loading ??= Promise.all(NAMES.map((name) => readFile(path.join(/* turbopackIgnore: true */ process.cwd(), "assets/fonts", FILES[name])))).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export async function registerFonts(doc: PDFKit.PDFDocument): Promise<void> {
  const data = await readFonts();
  NAMES.forEach((name, index) => doc.registerFont(name, data[index]));
}

/** What PDFKit knows about a font it has opened. It does not publish this. */
interface OpenFont {
  font: { characterSet: number[]; glyphForCodePoint(code: number): { id: number } };
  subset: { glyphs: number[] };
  /** The letters each glyph of the subset stands for when text is copied. */
  unicode: number[][];
}

const opened = (doc: PDFKit.PDFDocument, name: FontName): OpenFont => (doc.font(name) as unknown as { _font: OpenFont })._font;

/**
 * The vowel "ो" is drawn with the glyph of "ा". PDFKit names a glyph after the first letter it was used for, so text
 * copied from the file could have the wrong vowels. This gives every glyph its own letter. Call it after all drawing.
 */
export function nameGlyphs(doc: PDFKit.PDFDocument): void {
  for (const name of ["hindi", "hindiBold"] as const) {
    const { font, subset, unicode } = opened(doc, name);
    const letters = new Map<number, number>();
    for (const code of font.characterSet) {
      const { id } = font.glyphForCodePoint(code);
      if (!letters.has(id)) letters.set(id, code);
    }
    subset.glyphs.forEach((glyph, index) => {
      const letter = letters.get(glyph);
      if (letter !== undefined) unicode[index] = [letter];
    });
  }
}

export interface FontStyle {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export interface FontPiece {
  font: FontName;
  text: string;
}

/** Which characters a font has never changes, so it is worked out once per process. */
const COVERAGE = new Map<FontName, ReadonlySet<number>>();

const LETTER = /\p{L}/u;
/** Shown for a character that none of the fonts has. */
const MISSING = "□";

export class FontPicker {
  constructor(private readonly doc: PDFKit.PDFDocument) {}

  /** Splits text into pieces that one font can draw. */
  split(text: string, style: FontStyle): FontPiece[] {
    const order = preference(style);
    const pieces: FontPiece[] = [];
    for (const character of text) {
      const last = pieces.at(-1);
      // Digits, marks and punctuation stay in the font of the letters before them, so that words are shaped whole.
      const font = last && !LETTER.test(character) && this.has(last.font, character) ? last.font : order.find((name) => this.has(name, character));
      const shown = font ? character : MISSING;
      if (last && last.font === (font ?? "symbols")) last.text += shown;
      else pieces.push({ font: font ?? "symbols", text: shown });
    }
    return pieces;
  }

  /** There are no colour glyphs, so emoji become plain symbols where one exists and are left out otherwise. */
  withoutEmoji(text: string): string {
    return text
      .replace(EMOJI, (sequence) => {
        const [first = "", second = ""] = sequence;
        const space = sequence.endsWith(" ") ? " " : "";
        if (FLAG_LETTER.test(first)) return flagLetter(first) + flagLetter(second) + space;
        const symbol = SYMBOLS[first] ?? (NAMES.some((name) => this.has(name, first)) ? first : "");
        return symbol && symbol + space;
      })
      .replace(INVISIBLE, "");
  }

  private has(name: FontName, character: string): boolean {
    let characters = COVERAGE.get(name);
    if (!characters) {
      characters = new Set(opened(this.doc, name).font.characterSet);
      COVERAGE.set(name, characters);
    }
    return characters.has(character.codePointAt(0)!);
  }
}

function preference({ bold, italic, code }: FontStyle): FontName[] {
  const sans = bold ? (italic ? "sansBoldItalic" : "sansBold") : italic ? "sansItalic" : "sans";
  const hindi = bold ? "hindiBold" : "hindi";
  return code ? ["mono", hindi, sans, "symbols"] : [sans, hindi, "symbols", "mono"];
}

const EMOJI =
  /(?:\p{RI}{2}|\p{Extended_Pictographic}[\ufe0e\ufe0f\u{1f3fb}-\u{1f3ff}]*(?:\u200d\p{Extended_Pictographic}[\ufe0e\ufe0f\u{1f3fb}-\u{1f3ff}]*)*) ?/gu;
const INVISIBLE = /[\u00ad\u200b\u2060\u20e3\ufe00-\ufe0f\ufeff]/g;

const FLAG_LETTER = /^\p{RI}$/u;
const flagLetter = (character: string) => String.fromCodePoint(character.codePointAt(0)! - 0x1f1e6 + 0x41);

const SYMBOLS: Record<string, string> = {
  "✅": "✓", "✔": "✓", "❌": "✗", "❎": "✗", "✖": "✗", "⭐": "★", "🌟": "★", "❗": "!", "❓": "?",
  "➡": "→", "👉": "→", "⬅": "←", "⬆": "↑", "⬇": "↓",
  "🔴": "●", "🟠": "●", "🟡": "●", "🟢": "●", "🔵": "●", "🟣": "●", "⚫": "●", "⚪": "○",
};
