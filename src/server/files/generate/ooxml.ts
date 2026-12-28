import { strToU8, zipSync, type Zippable } from "fflate";
import { CHART_COLORS, COLOR, OFFICE_FONT } from "./theme";
import { cleanText } from "./text";

/** Building blocks of the Office file formats: XML text, relationships, the shared theme and the ZIP container. */

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\n": "&#10;", "\t": "&#9;" };

/** Text for an XML element. Characters XML cannot hold are dropped here too, so no caller can produce a broken file. */
export const escapeXml = (text: string): string => cleanText(text).replace(/[&<>]/g, (character) => ENTITIES[character]!);

/** Text for an XML attribute. */
export const escapeAttribute = (text: string): string => cleanText(text).replace(/[&<>"\n\t]/g, (character) => ENTITIES[character]!);

const OFFICE_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_RELATIONSHIP = "http://schemas.openxmlformats.org/package/2006/relationships";

export interface Relationship {
  id: string;
  /** Last part of the relationship type, e.g. "worksheet". */
  type: string;
  target: string;
}

export function relationshipsXml(relationships: Relationship[]): string {
  const items = relationships.map(({ id, type, target }) => {
    const base = type === "metadata/core-properties" ? PACKAGE_RELATIONSHIP : OFFICE_RELATIONSHIP;
    return `<Relationship Id="${id}" Type="${base}/${type}" Target="${escapeAttribute(target)}"/>`;
  });
  return `${XML_HEADER}<Relationships xmlns="${PACKAGE_RELATIONSHIP}">${items.join("")}</Relationships>`;
}

/** `types` maps the path of each part to its content type. */
export function contentTypesXml(types: Record<string, string>): string {
  const overrides = Object.entries(types).map(([path, type]) => `<Override PartName="/${escapeAttribute(path)}" ContentType="${type}"/>`);
  return (
    `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    `<Default Extension="xml" ContentType="application/xml"/>${overrides.join("")}</Types>`
  );
}

export function corePropertiesXml(properties: { title: string; creator: string; created?: Date }): string {
  const created = (properties.created ?? new Date()).toISOString().replace(/\.\d+Z$/, "Z");
  return (
    `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${escapeXml(properties.title)}</dc:title><dc:creator>${escapeXml(properties.creator)}</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`
  );
}

/** Colours and fonts that Office offers in its menus, so edits made later still match. */
export function themeXml(): string {
  const color = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`;
  const accents = CHART_COLORS.slice(0, 6).map((hex, index) => color(`accent${index + 1}`, hex));
  const font = (name: string) =>
    `<a:${name}><a:latin typeface="${OFFICE_FONT.body}"/><a:ea typeface=""/><a:cs typeface="${OFFICE_FONT.complex}"/>` +
    `<a:font script="Deva" typeface="${OFFICE_FONT.complex}"/></a:${name}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (width: number) => `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr">${fill}<a:prstDash val="solid"/></a:ln>`;
  const effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  return (
    `${XML_HEADER}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Mitra"><a:themeElements>` +
    `<a:clrScheme name="Mitra">${color("dk1", COLOR.ink)}${color("lt1", COLOR.page)}${color("dk2", COLOR.muted)}${color("lt2", COLOR.wash)}` +
    `${accents.join("")}${color("hlink", COLOR.accent)}${color("folHlink", COLOR.muted)}</a:clrScheme>` +
    `<a:fontScheme name="Mitra">${font("majorFont")}${font("minorFont")}</a:fontScheme>` +
    `<a:fmtScheme name="Mitra"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    `<a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>` +
    "</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"
  );
}

/** Packs the parts without folder entries, which some versions of Office refuse. The content types come first. */
export function zipParts(parts: Record<string, string | Uint8Array>): Buffer {
  const first = "[Content_Types].xml";
  const names = Object.keys(parts).filter((name) => name !== first && !name.endsWith("/"));
  const files: Zippable = {};
  for (const name of first in parts ? [first, ...names] : names) {
    const content = parts[name]!;
    files[name] = typeof content === "string" ? strToU8(content) : content;
  }
  return Buffer.from(zipSync(files, { level: 6 }));
}
