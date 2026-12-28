import { runsText, type Align, type Block, type Run } from "./markdown";
import { keepTogether, type Frame, type Row } from "./pdf-pages";
import { pdfSize, type Line, type TextLook, type TextSetter } from "./pdf-text";
import { fitTable } from "./table-layout";
import { COLOR, TYPE } from "./theme";

const PADDING = { x: 6, y: 4.5 };
/** Table rows and small tables up to this height are not split between two pages. */
const WHOLE = 230;

export interface TablePlace {
  x: number;
  width: number;
  frames: Frame[];
  color: string;
}

interface Column {
  x: number;
  width: number;
  align: Align;
}

/** Draws are done line by line, so a row that is taller than a page simply continues on the next one. */
export function tableRows(setter: TextSetter, table: Extract<Block, { type: "table" }>, place: TablePlace, lineHeight: (runs: Run[], size: number) => number): Row[] {
  const { size, widths } = fitTable(columnNeeds(setter, table, place.width), place.width, TYPE.table.map(pdfSize));
  let x = place.x;
  const columns = widths.map((width, index): Column => {
    const column = { x, width, align: table.align[index]! };
    x += width;
    return column;
  });
  const row = (cells: Run[][], look: TextLook, frames: Frame[], rule: { color: string; width: number }) => {
    const lines = cells.map((cell, index) => setter.wrap(cell, look, columns[index]!.width - 2 * PADDING.x));
    return cellRows(setter, lines, columns, { size, frames, rule, lineHeight: lineHeight(cells.flat(), size) });
  };
  const band = { x: place.x, width: place.width, fill: COLOR.wash };
  const header = keepTogether(row(table.header, { size, color: COLOR.ink, bold: true }, [...place.frames, band], { color: COLOR.ink, width: 0.9 }), true);
  const body = table.rows.flatMap((cells) => row(cells, { size, color: place.color }, place.frames, { color: COLOR.line, width: 0.6 }));
  const whole = [...header, ...body].reduce((sum, { height }) => sum + height, 0) <= WHOLE;
  if (!table.header.some((cell) => runsText(cell).trim())) return whole ? keepTogether(body) : body;
  // A cell that continues on the next page needs the space its first line would have had.
  const continued = [...header, { height: PADDING.y, gap: 0, keep: true, frames: place.frames, draw: () => undefined }];
  return [...header, ...(whole ? keepTogether(body) : body).map((part) => ({ ...part, repeat: part.starts ? header : continued }))];
}

/** Text widths grow with the type size, so measuring once at one point is enough. */
function columnNeeds(setter: TextSetter, { header, rows }: Extract<Block, { type: "table" }>, available: number) {
  const extents = header.map((cell, column) => {
    const cells = [setter.extent(cell, { size: 1, color: COLOR.ink, bold: true }), ...rows.map((row) => setter.extent(row[column] ?? [], { size: 1, color: COLOR.ink }))];
    return cells.reduce((most, extent) => ({ least: Math.max(most.least, extent.least), natural: Math.max(most.natural, extent.natural) }));
  });
  const padding = 2 * PADDING.x + 0.5;
  return (size: number) => extents.map(({ least, natural }) => ({ least: Math.min(available / 2, least * size + padding), natural: natural * size + padding }));
}

interface CellLook {
  size: number;
  lineHeight: number;
  frames: Frame[];
  rule: { color: string; width: number };
}

function cellRows(setter: TextSetter, cells: Line[][], columns: Column[], { size, lineHeight, frames, rule }: CellLook): Array<Row & { starts: boolean }> {
  const count = cells.reduce((most, lines) => Math.max(most, lines.length), 1);
  const whole = count * lineHeight <= WHOLE;
  return Array.from({ length: count }, (_, index) => {
    const above = index === 0 ? PADDING.y : 0;
    const isLast = index === count - 1;
    const height = above + lineHeight + (isLast ? PADDING.y : 0);
    return {
      starts: index === 0,
      height,
      gap: 0,
      keep: !isLast && (whole || index === 0 || index === count - 2),
      frames,
      draw: (top: number) => {
        cells.forEach((lines, column) => {
          const line = lines[index];
          if (line) setter.draw(line, aligned(line, columns[column]!), top + above + baselineIn(lineHeight, size));
        });
        if (isLast) setter.rule(columns[0]!.x, top + height, columns.at(-1)!.x + columns.at(-1)!.width - columns[0]!.x, rule);
      },
    };
  });
}

function aligned(line: Line, { x, width, align }: Column): number {
  const spare = width - 2 * PADDING.x - line.width;
  return x + PADDING.x + (align === "right" ? spare : align === "center" ? spare / 2 : 0);
}

/** Capital letters sit in the middle of the line. */
export const baselineIn = (lineHeight: number, size: number): number => lineHeight / 2 + size * 0.357;
