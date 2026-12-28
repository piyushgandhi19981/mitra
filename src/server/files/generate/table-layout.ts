/** Sharing the width of a page among the columns of a table, for Word documents, PDF files and slides. */

export interface ColumnNeed {
  /** Width of the longest word: below this, words would have to be broken. */
  least: number;
  /** Width of the longest cell without any wrapping. */
  natural: number;
}

/**
 * Short columns keep the width they need and long ones share the rest. The widths always add up to `available`,
 * so every table in a document is as wide as the text around it.
 */
export function shareWidth(columns: ColumnNeed[], available: number): number[] {
  const total = columns.reduce((sum, column) => sum + column.natural, 0);
  if (total <= available) return columns.map((column) => (total ? column.natural + ((available - total) * column.natural) / total : available / columns.length));

  let open = columns.map((_, index) => index);
  let rest = available;
  const widths = columns.map(() => 0);
  for (;;) {
    const share = rest / open.length;
    const settled = open.filter((index) => columns[index]!.natural <= share);
    if (!settled.length) break;
    for (const index of settled) {
      widths[index] = columns[index]!.natural;
      rest -= columns[index]!.natural;
    }
    open = open.filter((index) => !settled.includes(index));
  }
  // The square root keeps one very long column from squeezing the others.
  const weight = open.reduce((sum, index) => sum + Math.sqrt(columns[index]!.natural), 0);
  for (const index of open) widths[index] = Math.max(columns[index]!.least, (rest * Math.sqrt(columns[index]!.natural)) / weight);
  return shrink(widths, columns, available);
}

/** Takes what is too much from the columns that are wider than their longest word. */
function shrink(widths: number[], columns: ColumnNeed[], available: number): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const spare = widths.map((width, index) => Math.max(0, width - columns[index]!.least));
  const spareTotal = spare.reduce((sum, width) => sum + width, 0);
  if (total - spareTotal > available) return widths.map((width) => (width * available) / total);
  return widths.map((width, index) => (spareTotal ? width - ((total - available) * spare[index]!) / spareTotal : width));
}

/** The largest type size, from `sizes`, at which no word of the table has to be broken. */
export function fitTable(measure: (size: number) => ColumnNeed[], available: number, sizes: readonly number[]): { size: number; widths: number[] } {
  let size = sizes[0]!;
  let needs = measure(size);
  for (const smaller of sizes.slice(1)) {
    if (needs.reduce((sum, column) => sum + column.least, 0) <= available) break;
    size = smaller;
    needs = measure(size);
  }
  return { size, widths: shareWidth(needs, available) };
}
