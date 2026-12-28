import type PptxGenJS from "pptxgenjs";
import { planChart, sliceColor } from "./chart-plan";
import { points, type Area } from "./slide-text";
import { cleanLine } from "./text";
import { chartColor, COLOR, OFFICE_FONT } from "./theme";
import type { SlideChart } from "./types";

const LABEL_SIZE = 12;

/** Adds a native chart, whose numbers stay editable in PowerPoint. */
export function drawChart(slide: PptxGenJS.Slide, chart: SlideChart, area: Area): void {
  const { type, categories, series } = normalized(chart);
  const { code, axisCode, format } = numberFormat(series.flatMap(({ values }) => values));
  const plan = planChart({ type, categories, series, format }, points(area.w) * 0.88, LABEL_SIZE);
  const size = plan.horizontal ? Math.max(8, Math.min(LABEL_SIZE, Math.floor((points(area.h) * 0.75) / categories.length))) : LABEL_SIZE;
  const colors = type === "pie" ? categories.map((_, index) => sliceColor(index)) : series.map((_, index) => chartColor(index));
  // Without a legend the name of the series, which often holds the unit, needs another place.
  const unit = plan.legend ? "" : series[0]!.name;
  const data = series.map(({ name, values }) => ({ name, labels: categories, values: values as number[] }));
  slide.addChart(type as PptxGenJS.CHART_NAME, data, {
    ...area,
    objectName: "Chart",
    altText: `${{ bar: "Bar", line: "Line", pie: "Pie" }[type]} chart: ${series.map(({ name }) => name).join(", ")}`,
    chartColors: colors,
    showLegend: plan.legend,
    legendPos: type === "pie" ? "r" : "t",
    legendFontFace: OFFICE_FONT.body,
    legendFontSize: LABEL_SIZE,
    legendColor: COLOR.muted,
    ...(unit && { showTitle: true, title: unit, titleFontFace: OFFICE_FONT.body, titleFontSize: LABEL_SIZE, titleColor: COLOR.muted, titleBold: false }),
    ...axes(plan.labelled, plan.horizontal, axisCode, { fontFace: OFFICE_FONT.body, fontSize: size, color: COLOR.muted }),
    ...marks(type, plan, code, size),
  });
}

function axes(labelled: boolean, horizontal: boolean, code: string, { fontFace, fontSize, color }: { fontFace: string; fontSize: number; color: string }): PptxGenJS.IChartOpts {
  return {
    catAxisLabelFontFace: fontFace, catAxisLabelFontSize: fontSize, catAxisLabelColor: color, catAxisLineColor: COLOR.faint, catGridLine: { style: "none" },
    // Sideways bars are read from the top, but charts count from the bottom. The library knows "maxMin", its types do not.
    ...(horizontal && { catAxisOrientation: "maxMin" as "minMax" }),
    valAxisLabelFontFace: fontFace, valAxisLabelFontSize: fontSize, valAxisLabelColor: color, valAxisLabelFormatCode: code, valAxisLineShow: false,
    valAxisHidden: labelled,
    valGridLine: labelled ? { style: "none" } : { color: COLOR.line, size: 0.75, style: "solid" },
  };
}

function marks(type: SlideChart["type"], plan: { horizontal: boolean; labelled: boolean }, code: string, size: number): PptxGenJS.IChartOpts {
  const label = { dataLabelFontFace: OFFICE_FONT.body, dataLabelFontSize: size };
  if (type === "line") return { lineSize: 2.25, lineDataSymbol: "circle", lineDataSymbolSize: 7 };
  if (type === "pie") return { ...label, showPercent: true, showValue: false, showLabel: false, showLeaderLines: false, dataLabelColor: COLOR.page, dataLabelFontBold: true, dataBorder: { pt: 1.5, color: COLOR.page } };
  return {
    barDir: plan.horizontal ? "bar" : "col", barGapWidthPct: 60,
    ...(plan.labelled ? { ...label, showValue: true, dataLabelPosition: "outEnd" as const, dataLabelColor: COLOR.ink, dataLabelFormatCode: code } : { showValue: false }),
  };
}

type Values = Array<number | null>;

/** Fills gaps in uneven data. A pie can only show one series without negative numbers, so other data becomes bars. */
function normalized({ type, categories, series }: SlideChart): { type: SlideChart["type"]; categories: string[]; series: Array<{ name: string; values: Values }> } {
  const length = Math.max(categories.length, ...series.map(({ values }) => values?.length ?? 0));
  const filled = series.map(({ name, values }, index) => ({
    name: cleanLine(name) || `Series ${index + 1}`,
    values: Array.from({ length }, (_, position): number | null => (Number.isFinite(values?.[position]) ? values[position]! : null)),
  }));
  const isPie = type === "pie" && filled.length === 1 && filled[0]!.values.every((value) => value !== null && value >= 0) && filled[0]!.values.some(Boolean);
  return {
    type: type === "pie" && !isPie ? "bar" : type,
    categories: Array.from({ length }, (_, index) => cleanLine(categories[index]) || String(index + 1)),
    series: filled,
  };
}

/** Labels show as many decimals as the data has, but not more than two. Axes of large numbers need none. */
function numberFormat(values: Values): { code: string; axisCode: string; format(value: number): string } {
  const largest = values.reduce<number>((most, value) => Math.max(most, Math.abs(value ?? 0)), 0);
  const decimals = largest >= 10_000 ? 0 : values.reduce<number>((most, value) => Math.max(most, value === null ? 0 : (String(Math.round(value * 100) / 100).split(".")[1]?.length ?? 0)), 0);
  const digits = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const code = decimals ? `#,##0.${"0".repeat(decimals)}` : "#,##0";
  return { code, axisCode: largest >= 5 ? "#,##0" : code, format: (value) => value.toLocaleString("en-US", digits) };
}
