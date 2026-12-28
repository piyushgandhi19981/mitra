import { unzipSync } from "fflate";
import { AppError } from "../../errors";

/**
 * Office files are ZIP archives, so an attacker can craft a tiny file that expands to gigabytes.
 * Sizes are checked from the directory before anything is decompressed, and the decompressor
 * cannot write past the declared size.
 */
export const ZIP_LIMITS = { entries: 4_000, entryBytes: 50_000_000, totalBytes: 100_000_000, ratio: 300 };

export class UnsafeArchiveError extends AppError {
  constructor(message: string) {
    super("unsafe_file", message, 422);
  }
}

export interface ZipEntryInfo {
  name: string;
  size: number;
  compressedSize: number;
}

/** Reads the matching entries, enforcing the limits across the whole archive. */
export function readZip(bytes: Uint8Array, wanted: (name: string) => boolean = () => true): Map<string, Uint8Array> {
  let entries = 0;
  let total = 0;
  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, {
      filter(file) {
        entries += 1;
        total += file.originalSize;
        if (entries > ZIP_LIMITS.entries) throw new UnsafeArchiveError("This file contains too many parts to open safely.");
        if (file.originalSize > ZIP_LIMITS.entryBytes || total > ZIP_LIMITS.totalBytes) {
          throw new UnsafeArchiveError("This file expands to an unsafe size, so it was not opened.");
        }
        if (file.originalSize > 1_000_000 && file.originalSize > file.size * ZIP_LIMITS.ratio) {
          throw new UnsafeArchiveError("This file looks like a compression bomb, so it was not opened.");
        }
        return wanted(file.name);
      },
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("unreadable_file", "This file is damaged and could not be opened.", 422);
  }
  return new Map(Object.entries(extracted));
}

export function listZip(bytes: Uint8Array): ZipEntryInfo[] {
  const list: ZipEntryInfo[] = [];
  readZip(bytes, () => false);
  unzipSync(bytes, {
    filter(file) {
      list.push({ name: file.name, size: file.originalSize, compressedSize: file.size });
      return false;
    },
  });
  return list;
}
