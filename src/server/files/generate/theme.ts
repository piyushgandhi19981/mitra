/**
 * Mitra's visual identity, shared by every generated file so that a report, a deck and a workbook made for the
 * same task look like one family. Colours are hex without "#", the way Office formats write them.
 */

export const COLOR = {
  ink: "1C1917",
  muted: "57534E",
  faint: "A8A29E",
  line: "E7E5E4",
  wash: "FAFAF9",
  page: "FFFFFF",
  /** For shapes and very large type only: it is too light for small text on white. */
  marigold: "E08A1E",
  /** Marigold dark enough for small text on white. */
  accent: "9A5B0B",
} as const;

/** Series colours in a fixed order. Neighbours stay distinct for colour-blind readers and all reach 3:1 on white. */
export const CHART_COLORS = ["C9740E", "096C94", "576D20", "C76798", "923523", "369DD1", "584995", "40936B"] as const;

export const chartColor = (index: number): string => CHART_COLORS[index % CHART_COLORS.length]!;

/** Fonts that ship with Office, so files look the same on the reader's computer. `complex` covers Devanagari. */
export const OFFICE_FONT = { body: "Calibri", complex: "Nirmala UI", mono: "Consolas" } as const;

/** Type sizes of documents, in points. */
export const TYPE = {
  title: 28,
  subtitle: 14,
  heading: [18, 14, 12, 11, 11, 11],
  body: 11,
  /** Tables with many columns use the smaller sizes. */
  table: [10, 9, 8, 7],
  small: 9,
  code: 9.5,
} as const;

export const headingSize = (level: number): number => TYPE.heading[Math.min(level, TYPE.heading.length) - 1] ?? TYPE.body;

/** Vertical rhythm of documents, in points. */
export const SPACE = {
  paragraph: 8,
  listItem: 4,
  block: 12,
  beforeHeading: [22, 16, 12, 10, 10, 10],
  afterHeading: [7, 5, 4, 3, 3, 3],
  /** How far lists and quotes move in with every level. */
  indent: 18,
  /** Page margins: a comfortable line length on A4. */
  margin: 68,
} as const;

/** A4 in points. */
export const PAGE = { width: 595.28, height: 841.89 } as const;

export const FOOTER_NOTE = "Prepared with Mitra";
