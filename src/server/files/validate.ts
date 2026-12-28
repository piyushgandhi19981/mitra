import { AppError } from "../errors";
import { listZip } from "./parse/zip";

/**
 * Decides whether an uploaded file is accepted. The content is trusted over the file name: a program
 * renamed to "report.pdf" is rejected because its first bytes say what it really is.
 */

export type FileKind = "pdf" | "docx" | "xlsx" | "pptx" | "table" | "html" | "text" | "image";

export interface FileVerdict {
  kind: FileKind;
  mime: string;
  warnings: string[];
}

export const MAX_FILE_BYTES = 20_000_000;

const OFFICE = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

export const MIME_BY_EXTENSION: Record<string, string> = {
  ...OFFICE,
  pdf: "application/pdf",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  html: "text/html",
  htm: "text/html",
  md: "text/markdown",
  json: "application/json",
  ics: "text/calendar",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

const TEXT_EXTENSIONS = new Set(
  ("txt md markdown json jsonl ndjson yaml yml toml ini cfg conf log xml svg sql graphql proto css scss less js jsx mjs cjs ts tsx mts cts vue svelte " +
    "py rb php java kt kts scala go rs c h cc cpp hpp cs swift m mm dart lua r jl pl sh bash zsh ps1 bat gradle dockerfile makefile env example diff patch tex rst ics eml srt vtt").split(" "),
);

const starts = (bytes: Uint8Array, ...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
const ascii = (bytes: Uint8Array, from: number, to: number) => Buffer.from(bytes.subarray(from, to)).toString("latin1");

const reject = (message: string): never => {
  throw new AppError("unsafe_file", message, 422);
};

export function extensionOf(name: string): string {
  const base = name.toLowerCase().split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : base === "dockerfile" || base === "makefile" ? base : "";
}

/** Removes path parts, control characters and the invisible characters used to disguise extensions. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s]+$/g, "");
  if (!cleaned) return "file";
  const extension = extensionOf(cleaned);
  const stem = extension ? cleaned.slice(0, -(extension.length + 1)) : cleaned;
  return extension ? `${stem.slice(0, 110)}.${extension.slice(0, 10)}` : stem.slice(0, 120);
}

export function inspectFile(bytes: Uint8Array, name: string): FileVerdict {
  if (bytes.length === 0) reject("This file is empty.");
  if (bytes.length > MAX_FILE_BYTES) reject("This file is larger than 20 MB.");
  blockDangerous(bytes);

  const extension = extensionOf(name);
  if (ascii(bytes, 0, 1024).includes("%PDF-")) {
    expectExtension(extension, ["pdf"]);
    return { kind: "pdf", mime: "application/pdf", warnings: pdfWarnings(bytes) };
  }
  if (starts(bytes, 0x50, 0x4b)) return inspectOffice(bytes, extension);

  const image = imageMime(bytes);
  if (image) {
    expectExtension(extension, ["png", "jpg", "jpeg", "webp", "gif"]);
    return { kind: "image", mime: image, warnings: [] };
  }
  if (extension in OFFICE || extension === "pdf" || ["png", "jpg", "jpeg", "webp", "gif"].includes(extension)) {
    reject(`This does not look like a real .${extension} file.`);
  }
  if (!["csv", "tsv", "html", "htm", ""].includes(extension) && !TEXT_EXTENSIONS.has(extension)) {
    reject(`Files of type .${extension} are not supported. Try PDF, Word, Excel, PowerPoint, CSV, images, text or code.`);
  }
  if (!looksLikeText(bytes)) reject("This file is not readable text and its type is not supported.");
  if (extension === "csv" || extension === "tsv") return { kind: "table", mime: MIME_BY_EXTENSION[extension]!, warnings: [] };
  if (extension === "html" || extension === "htm") return { kind: "html", mime: "text/html", warnings: [] };
  return { kind: "text", mime: MIME_BY_EXTENSION[extension] ?? "text/plain", warnings: [] };
}

function blockDangerous(bytes: Uint8Array): void {
  const program = starts(bytes, 0x4d, 0x5a) || starts(bytes, 0x7f, 0x45, 0x4c, 0x46) || starts(bytes, 0xca, 0xfe, 0xba, 0xbe) ||
    starts(bytes, 0xcf, 0xfa, 0xed, 0xfe) || starts(bytes, 0xfe, 0xed, 0xfa, 0xcf) || starts(bytes, 0x00, 0x61, 0x73, 0x6d);
  if (program) reject("This is a program, not a document, so it was blocked.");
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    reject("This is an old Office format or a password-protected file. Save it as .docx, .xlsx or .pptx without a password and try again.");
  }
  // The industry-standard harmless test string that every malware scanner must detect.
  if (bytes.length < 5_000 && ascii(bytes, 0, bytes.length).includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")) {
    reject("This file matches a malware test signature, so it was blocked.");
  }
}

function inspectOffice(bytes: Uint8Array, extension: string): FileVerdict {
  const names = listZip(bytes).map((entry) => entry.name);
  const has = (path: string) => names.includes(path);
  const kind = has("word/document.xml") ? "docx" : has("xl/workbook.xml") ? "xlsx" : has("ppt/presentation.xml") ? "pptx" : null;
  if (!kind) reject("Archives are not supported. Please upload the files inside it one by one.");
  const found = kind as keyof typeof OFFICE;
  if (names.some((entry) => /vbaProject\.bin$|\/macrosheets\/|\/activeX\//i.test(entry))) {
    reject("This file contains macros, which can carry malware. Save a copy without macros and upload that.");
  }
  expectExtension(extension, [found]);
  const warnings: string[] = [];
  if (names.some((entry) => /\/embeddings\/.*\.(bin|exe|js|vbs|bat|cmd|ps1)$/i.test(entry))) {
    warnings.push("Contains embedded objects. Mitra reads only the text and never opens them.");
  }
  return { kind: found, mime: OFFICE[found], warnings };
}

function expectExtension(actual: string, allowed: string[]): void {
  if (!allowed.includes(actual)) reject(`The content of this file does not match its name (.${actual || "no extension"}).`);
}

function pdfWarnings(bytes: Uint8Array): string[] {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const warnings: string[] = [];
  if (/\/(JavaScript|JS|Launch|RichMedia|XFA)\b/.test(text)) warnings.push("Contains scripts or active content. Mitra reads only the text and never runs them.");
  if (/\/EmbeddedFiles?\b/.test(text)) warnings.push("Contains attached files. Mitra ignores them.");
  if (/\/Encrypt\b/.test(text)) warnings.push("This PDF is protected, so some text may be missing.");
  return warnings;
}

function imageMime(bytes: Uint8Array): string | null {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (ascii(bytes, 0, 4) === "GIF8") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp";
  return null;
}

function looksLikeText(bytes: Uint8Array): boolean {
  try {
    const text = decodeText(bytes.subarray(0, 64_000), true);
    let control = 0;
    for (const char of text) {
      const code = char.charCodeAt(0);
      if (code < 32 && code !== 9 && code !== 10 && code !== 13 && code !== 12) control += 1;
    }
    return control <= text.length * 0.005;
  } catch {
    return false;
  }
}

/** UTF-8 first, then UTF-16 by its marker, then Windows-1252 for older exports. */
export function decodeText(bytes: Uint8Array, partial = false): string {
  if (starts(bytes, 0xff, 0xfe)) return new TextDecoder("utf-16le").decode(bytes);
  if (starts(bytes, 0xfe, 0xff)) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: partial });
  } catch {
    if (bytes.includes(0)) throw new AppError("unreadable_file", "This file is not readable text.", 422);
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
