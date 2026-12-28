import { prepareDocument } from "./document-model";
import type { DocumentFormat, DocumentSpec } from "./types";

/** Turns Markdown with citations into a finished document. The writers are loaded on demand: they are large. */
export async function buildDocument(spec: DocumentSpec, format: DocumentFormat): Promise<Buffer> {
  const document = prepareDocument(spec);
  switch (format) {
    case "docx":
      return (await import("./document-docx")).writeDocx(document);
    case "pdf":
      return (await import("./document-pdf")).writePdf(document);
    case "html":
      return Buffer.from((await import("./document-html")).writeHtml(document), "utf8");
    case "md":
      return Buffer.from((await import("./document-markdown")).writeMarkdown(document), "utf8");
  }
}
