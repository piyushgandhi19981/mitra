/** Splits a document into pages. It only knows about heights, so it works the same for text, tables and code. */

/** A strip of the page, usually one line of text. Pages are only ever broken between rows. */
export interface Row {
  height: number;
  /** Space above the row, left out at the top of a page. */
  gap: number;
  /** The row has to be on the same page as the one after it. */
  keep: boolean;
  /** Backgrounds and bars. The same object on neighbouring rows is drawn as one shape around all of them. */
  frames: Frame[];
  /** Rows that are shown again when this row starts a page, such as the header of a table. */
  repeat?: Row[];
  draw(top: number): void;
}

export interface Frame {
  x: number;
  width: number;
  fill: string;
  border?: string;
  /** How far the frame reaches above and below its rows. */
  outset?: number;
}

export interface PlacedRow {
  row: Row;
  top: number;
}

export function paginate(rows: Row[], height: number): PlacedRow[][] {
  const pages: PlacedRow[][] = [];
  let page: PlacedRow[] = [];
  let bottom = 0;
  const place = (row: Row) => {
    const top = page.length ? bottom + row.gap : 0;
    page.push({ row, top });
    bottom = top + row.height;
  };
  for (let index = 0; index < rows.length;) {
    const group = groupAt(rows, index, height);
    if (page.length && bottom + group[0]!.gap + heightOf(group) > height) {
      pages.push(page);
      page = [];
      bottom = 0;
      const header = group[0]!.repeat ?? [];
      if (heightOf(header) + heightOf(group) <= height) header.forEach(place);
    }
    group.forEach(place);
    index += group.length;
  }
  return page.length || !pages.length ? [...pages, page] : pages;
}

/** The rows that have to stay together, or as many of them as one page can hold. */
function groupAt(rows: Row[], start: number, height: number): Row[] {
  const group = [rows[start]!];
  while (group.at(-1)!.keep && start + group.length < rows.length) {
    group.push(rows[start + group.length]!);
    if (heightOf(group) > height) return group.slice(0, -1);
  }
  return group;
}

/** The gap above the first row does not count. */
const heightOf = (rows: Row[]): number => rows.reduce((sum, row, index) => sum + row.height + (index ? row.gap : 0), 0);

/** Keeps the first two and the last two lines of a text together, so that no line is left alone on a page. */
export function avoidLoneLines(rows: Row[]): Row[] {
  const last = rows.length - 1;
  return rows.map((row, index) => (index < last && (index === 0 || index === last - 1) ? { ...row, keep: true } : row));
}

export const keepTogether = <T extends Row>(rows: T[], withNext = false): T[] =>
  rows.map((row, index) => (withNext || index < rows.length - 1 ? { ...row, keep: true } : row));
