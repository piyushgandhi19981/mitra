import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { ResultCode, startActivityAsync } from "expo-intent-launcher";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import type { FileView } from "@shared/types";
import { ApiFailure, authorization, getConnection } from "./api";
import { cleanName, uploadParts } from "./upload-parts";

export interface PickedFile {
  name: string;
  size: number;
  /** Reads one piece, so that a large file never has to fit into memory at once. */
  read(from: number, length: number): Promise<Uint8Array<ArrayBuffer> | Blob>;
}

export async function pickFiles(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return result.assets.map((asset) => {
    const file = new File(asset.uri);
    return {
      name: asset.name,
      size: asset.size ?? file.size,
      async read(from, length) {
        const handle = file.open();
        try {
          handle.offset = from;
          return await handle.readBytes(length);
        } finally {
          handle.close();
        }
      },
    };
  });
}

export const uploadFile = uploadParts;

const folder = () => new Directory(Paths.cache, "mitra-files");

/** Copies of files that were attached or shared stay only until the next start of the app. */
export function clearDownloads(): void {
  for (const copies of [folder(), new Directory(Paths.cache, "DocumentPicker")]) {
    try {
      if (copies.exists) copies.delete();
    } catch {
      // Android clears the cache itself when space runs out.
    }
  }
}

async function download(file: FileView): Promise<File> {
  const target = new Directory(folder(), file.id.replace(/[^\w-]/g, ""));
  target.create({ intermediates: true, idempotent: true });
  return File.downloadFileAsync(`${getConnection()?.address}/api/files/${file.id}/download`, new File(target, cleanName(file.name)), { headers: authorization(), idempotent: true });
}

export async function shareFile(file: FileView): Promise<void> {
  const local = await download(file);
  await Sharing.shareAsync(local.uri, { mimeType: file.mime, dialogTitle: file.name });
}

/** Opens the "Save as" window of Android. Returns false when the user changed their mind. */
export async function saveFile(file: FileView): Promise<boolean> {
  if (Platform.OS !== "android") {
    // On an iPhone the share window contains "Save to Files".
    await shareFile(file);
    return false;
  }
  const local = await download(file);
  try {
    const place = await startActivityAsync("android.intent.action.CREATE_DOCUMENT", {
      type: file.mime || "application/octet-stream",
      category: "android.intent.category.OPENABLE",
      extra: { "android.intent.extra.TITLE": cleanName(file.name) },
    });
    if (place.resultCode !== ResultCode.Success || !place.data) return false;
    await new File(place.data).write(await local.bytes());
    return true;
  } catch {
    throw new ApiFailure("saveFailed", 0, "saveFailed");
  } finally {
    local.delete();
  }
}
