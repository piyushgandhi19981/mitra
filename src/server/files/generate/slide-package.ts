import { strFromU8, unzipSync } from "fflate";
import { themeXml, zipParts } from "./ooxml";
import { COLOR, OFFICE_FONT } from "./theme";

/**
 * Repairs what the slide library gets wrong in the finished file: Hindi text without a Hindi font, paragraphs whose
 * settings are repeated for every run, shapes that share a number, and entries for slide masters that do not exist.
 */
export function polishPackage(bytes: Uint8Array): Buffer {
  const files = unzipSync(bytes);
  const parts: Record<string, string | Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith("/")) continue;
    if (/^ppt\/(slides|slideLayouts|slideMasters|notesSlides)\/[^/]+\.xml$/.test(name)) parts[name] = polishSlide(strFromU8(data));
    else if (/^ppt\/charts\/chart[^/]*\.xml$/.test(name)) parts[name] = polishChart(strFromU8(data));
    else parts[name] = data;
  }
  parts["ppt/theme/theme1.xml"] = themeXml();
  parts["[Content_Types].xml"] = strFromU8(files["[Content_Types].xml"]!).replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (entry, name: string) =>
    name in parts ? entry : "",
  );
  return zipParts(parts);
}

function polishSlide(xml: string): string {
  let shapes = 0;
  return complexFont(xml)
    .replace(/<a:p>[\s\S]*?<\/a:p>/g, keepFirstSettings)
    .replace(/<a:buSzPct/g, `<a:buClr><a:srgbClr val="${COLOR.marigold}"/></a:buClr><a:buSzPct`)
    .replace(/(<p:cNvPr id=")\d+"/g, (_, start: string) => `${start}${(shapes += 1)}"`);
}

const complexFont = (xml: string) => xml.replace(/<a:cs typeface="[^"]*"/g, `<a:cs typeface="${OFFICE_FONT.complex}"`);

function keepFirstSettings(paragraph: string): string {
  let count = 0;
  return paragraph.replace(/<a:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/a:pPr>)/g, (settings) => ((count += 1) === 1 ? settings : ""));
}

function polishChart(xml: string): string {
  // Points without a value have to be missing, not empty.
  const fixed = complexFont(xml).replace(/<c:pt idx="\d+">\s*<c:v>\s*<\/c:v>\s*<\/c:pt>/g, "");
  if (!fixed.includes('<c:orientation val="maxMin"/>')) return fixed;
  // Turning the order of the bars around moves the numbers to the top. This brings them back to the bottom.
  return fixed.replace(/<c:valAx>[\s\S]*?<\/c:valAx>/g, (axis) =>
    axis.replace('<c:crosses val="autoZero"/>', '<c:crosses val="max"/>').replace(/<c:tickLblPos val="\w+"\/>/, '<c:tickLblPos val="nextTo"/>'),
  );
}
