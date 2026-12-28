import { planChart, sliceColor, type ChartPlan } from "./chart-plan";
import { escapeAttribute, escapeXml, XML_HEADER } from "./ooxml";
import type { ColumnFormat } from "./sheet-format";
import { chartColor, COLOR } from "./theme";

/** Native Excel charts, written as DrawingML. They read their data from the sheet, so they follow every edit. */

export interface SheetChart {
  type: "bar" | "line" | "pie";
  title: string;
  /** Cell ranges such as 'Budget'!$A$4:$A$12, together with what is in them now. */
  categories: { range: string; texts: string[]; values: Array<number | null> | null; code: string };
  series: Array<{ nameCell: string; name: string; range: string; values: Array<number | null>; code: string }>;
  label: ColumnFormat;
  axis: ColumnFormat;
  /** In pixels. */
  width: number;
  height: number;
}

const LABEL_SIZE = 9;
const CATEGORY_AXIS = 111111111;
const VALUE_AXIS = 222222222;

export function chartXml(chart: SheetChart): string {
  const plan = planChart({ ...chart, categories: chart.categories.texts, format: chart.label.toText }, chart.width * 0.75 * 0.9, LABEL_SIZE);
  const plot = chart.type === "pie" ? pie(chart) : chart.type === "line" ? lines(chart) : bars(chart, plan);
  const axes = chart.type === "pie" ? "" : categoryAxis(chart, plan) + valueAxis(chart, plan);
  const legend = plan.legend ? `<c:legend><c:legendPos val="${chart.type === "pie" ? "r" : "b"}"/><c:overlay val="0"/>${textStyle(LABEL_SIZE, COLOR.muted)}</c:legend>` : "";
  return (
    `${XML_HEADER}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ` +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<c:roundedCorners val="0"/><c:chart>${title(chart.title)}<c:autoTitleDeleted val="${chart.title ? 0 : 1}"/>` +
    `<c:plotArea><c:layout/>${plot}${axes}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legend}` +
    '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>' +
    `<c:spPr>${fill(COLOR.page)}${stroke(COLOR.line, 9525)}</c:spPr>${textStyle(LABEL_SIZE, COLOR.muted)}</c:chartSpace>`
  );
}

/** Places the chart on the sheet. `column` and `row` count from 0. */
export function drawingXml(anchor: { column: number; row: number; offset: number; width: number; height: number; description: string }): string {
  const emu = (pixels: number) => Math.round(pixels * 9525);
  return (
    `${XML_HEADER}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" ` +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor>' +
    `<xdr:from><xdr:col>${anchor.column}</xdr:col><xdr:colOff>${emu(anchor.offset)}</xdr:colOff><xdr:row>${anchor.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
    `<xdr:ext cx="${emu(anchor.width)}" cy="${emu(anchor.height)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>` +
    `<xdr:cNvPr id="2" name="Chart 1" descr="${escapeAttribute(anchor.description)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
    '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic>' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">' +
    '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/>' +
    "</a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>"
  );
}

/* ------------------------------------------------------------------- plots */

function bars(chart: SheetChart, plan: ChartPlan): string {
  const series = chart.series.map((_, index) => {
    const labels = plan.labelled ? valueLabels(chart) : "";
    return seriesXml(chart, index, `<c:spPr>${fill(chartColor(index))}</c:spPr><c:invertIfNegative val="0"/>${labels}`);
  });
  return (
    `<c:barChart><c:barDir val="${plan.horizontal ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series.join("")}` +
    `<c:gapWidth val="${chart.series.length > 1 ? 70 : 55}"/>${axisIds}</c:barChart>`
  );
}

function lines(chart: SheetChart): string {
  // Dots help to read a few points, but turn a long series into a string of beads.
  const marked = chart.categories.texts.length <= 24;
  const series = chart.series.map((_, index) => {
    const color = chartColor(index);
    const dot = `<c:symbol val="circle"/><c:size val="6"/><c:spPr>${fill(color)}${stroke(COLOR.page, 9525)}</c:spPr>`;
    const look = `<c:spPr>${stroke(color, 25400)}</c:spPr><c:marker>${marked ? dot : '<c:symbol val="none"/>'}</c:marker>`;
    return seriesXml(chart, index, look, '<c:smooth val="0"/>');
  });
  return `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series.join("")}<c:marker val="1"/>${axisIds}</c:lineChart>`;
}

function pie(chart: SheetChart): string {
  const slices = chart.categories.texts.map(
    (_, index) => `<c:dPt><c:idx val="${index}"/><c:bubble3D val="0"/><c:spPr>${fill(sliceColor(index))}${stroke(COLOR.page, 19050)}</c:spPr></c:dPt>`,
  );
  const labels =
    `<c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${textStyle(LABEL_SIZE, COLOR.ink)}` +
    `<c:dLblPos val="outEnd"/>${shown({ percent: true })}<c:showLeaderLines val="1"/></c:dLbls>`;
  const series = seriesXml({ ...chart, series: chart.series.slice(0, 1) }, 0, slices.join("") + labels);
  return `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`;
}

const axisIds = `<c:axId val="${CATEGORY_AXIS}"/><c:axId val="${VALUE_AXIS}"/>`;

function seriesXml(chart: SheetChart, index: number, look: string, end = ""): string {
  const series = chart.series[index]!;
  const { range, texts, values, code } = chart.categories;
  const categories = values ? numberData(range, values, code) : textData(range, texts);
  return (
    `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx>${textData(series.nameCell, [series.name])}</c:tx>${look}` +
    `<c:cat>${categories}</c:cat><c:val>${numberData(series.range, series.values, series.code)}</c:val>${end}</c:ser>`
  );
}

function textData(range: string, texts: string[]): string {
  const points = texts.map((text, index) => `<c:pt idx="${index}"><c:v>${escapeXml(text)}</c:v></c:pt>`);
  return `<c:strRef><c:f>${escapeXml(range)}</c:f><c:strCache><c:ptCount val="${texts.length}"/>${points.join("")}</c:strCache></c:strRef>`;
}

function numberData(range: string, values: Array<number | null>, code: string): string {
  const points = values.map((value, index) => (value === null ? "" : `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`));
  return (
    `<c:numRef><c:f>${escapeXml(range)}</c:f><c:numCache><c:formatCode>${escapeXml(code || "General")}</c:formatCode>` +
    `<c:ptCount val="${values.length}"/>${points.join("")}</c:numCache></c:numRef>`
  );
}

const shown = ({ value = false, percent = false }): string =>
  `<c:showLegendKey val="0"/><c:showVal val="${value ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/>` +
  `<c:showPercent val="${percent ? 1 : 0}"/><c:showBubbleSize val="0"/>`;

const valueLabels = (chart: SheetChart): string =>
  `<c:dLbls>${numberFormat(chart.label)}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${textStyle(LABEL_SIZE, COLOR.ink)}` +
  `<c:dLblPos val="outEnd"/>${shown({ value: true })}</c:dLbls>`;

const numberFormat = (format: ColumnFormat): string => `<c:numFmt formatCode="${escapeAttribute(format.code || "General")}" sourceLinked="0"/>`;

/* -------------------------------------------------------------------- axes */

function categoryAxis(chart: SheetChart, plan: ChartPlan): string {
  // Sideways bars start at the bottom unless the axis is turned around. The sheet reads from the top.
  const direction = plan.horizontal ? "maxMin" : "minMax";
  return (
    `<c:catAx><c:axId val="${CATEGORY_AXIS}"/><c:scaling><c:orientation val="${direction}"/></c:scaling><c:delete val="0"/>` +
    `<c:axPos val="${plan.horizontal ? "l" : "b"}"/><c:numFmt formatCode="${escapeAttribute(chart.categories.code || "General")}" sourceLinked="1"/>` +
    '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>' +
    `<c:spPr>${stroke(COLOR.faint, 9525)}</c:spPr>${textStyle(LABEL_SIZE, COLOR.muted)}<c:crossAx val="${VALUE_AXIS}"/><c:crosses val="autoZero"/>` +
    '<c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="1"/></c:catAx>'
  );
}

function valueAxis(chart: SheetChart, plan: ChartPlan): string {
  const grid = plan.labelled ? "" : `<c:majorGridlines><c:spPr>${stroke(COLOR.line, 9525)}</c:spPr></c:majorGridlines>`;
  return (
    `<c:valAx><c:axId val="${VALUE_AXIS}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${plan.labelled ? 1 : 0}"/>` +
    `<c:axPos val="${plan.horizontal ? "b" : "l"}"/>${grid}${numberFormat(chart.axis)}` +
    '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>' +
    `${textStyle(LABEL_SIZE, COLOR.muted)}<c:crossAx val="${CATEGORY_AXIS}"/><c:crosses val="${plan.horizontal ? "max" : "autoZero"}"/>` +
    '<c:crossBetween val="between"/></c:valAx>'
  );
}

/* ------------------------------------------------------------------- looks */

const fill = (color: string) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
const stroke = (color: string, width: number) => `<a:ln w="${width}" cap="rnd">${fill(color)}<a:round/></a:ln>`;

const characters = (size: number, color: string, bold: boolean, tag: string) =>
  `<a:${tag} ${tag === "rPr" ? 'lang="en-US" ' : ""}sz="${size * 100}" b="${bold ? 1 : 0}">${fill(color)}<a:latin typeface="+mn-lt"/><a:cs typeface="+mn-cs"/></a:${tag}>`;

const textStyle = (size: number, color: string) =>
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${characters(size, color, false, "defRPr")}</a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;

const title = (text: string) =>
  text
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${characters(13, COLOR.ink, true, "defRPr")}</a:pPr>` +
      `<a:r>${characters(13, COLOR.ink, true, "rPr")}<a:t>${escapeXml(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : "";
