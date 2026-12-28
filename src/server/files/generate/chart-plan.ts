import { textWidth } from "./metrics";
import { CHART_COLORS, chartColor, COLOR } from "./theme";

/** Decisions about the look of a chart that workbooks and decks share. */

export interface ChartContent {
  type: "bar" | "line" | "pie";
  categories: string[];
  series: Array<{ name: string; values: Array<number | null> }>;
  /** A value the way its label shows it. */
  format(value: number): string;
}

export interface ChartPlan {
  /** Bars run sideways when their names are too long to stand next to each other. */
  horizontal: boolean;
  /** Values stand on the bars, so the chart needs no axis and no grid lines. */
  labelled: boolean;
  legend: boolean;
}

/** More values than this turn into noise. A list of sideways bars stays readable for longer. */
const MAX_LABELLED = 12;
const MAX_LABELLED_ROWS = 24;

/** `width` is the width of the plot in points and `size` the type size of its labels. */
export function planChart(chart: ChartContent, width: number, size: number): ChartPlan {
  const legend = chart.type === "pie" || chart.series.length > 1;
  if (chart.type !== "bar") return { horizontal: false, labelled: false, legend };
  const room = width / Math.max(1, chart.categories.length) / size;
  const words = chart.categories.flatMap((name) => name.split(/\s+/));
  const horizontal = widest(words) > room || widest(chart.categories) > room * 1.8;
  const values = chart.series.flatMap((series) => series.values).flatMap((value) => (value === null ? [] : [chart.format(value)]));
  const labelled = chart.series.length === 1 && (horizontal ? values.length <= MAX_LABELLED_ROWS : values.length <= MAX_LABELLED && widest(values) < room * 0.95);
  return { horizontal, labelled, legend };
}

const widest = (texts: string[]): number => texts.reduce((most, text) => Math.max(most, textWidth(text)), 0);

/** Slices beyond the palette turn grey instead of repeating a colour that already means something else. */
export const sliceColor = (index: number): string => (index < CHART_COLORS.length ? chartColor(index) : index % 2 ? COLOR.faint : COLOR.muted);
