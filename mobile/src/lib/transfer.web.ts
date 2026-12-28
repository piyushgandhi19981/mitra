import * as DocumentPicker from "expo-document-picker";
import type { FileView } from "@shared/types";
import { request } from "./api";
import type { PickedFile } from "./transfer";
import { cleanName, uploadParts } from "./upload-parts";

/** Only for trying the app in a browser during development. */
export async function pickFiles(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true });
  if (result.canceled) return [];
  return result.assets.flatMap(({ file, name }) => (file ? [{ name, size: file.size, read: async (from: number, length: number) => file.slice(from, from + length) }] : []));
}

export const uploadFile = uploadParts;
export const clearDownloads = (): void => undefined;

export async function saveFile(file: FileView): Promise<boolean> {
  const url = URL.createObjectURL(await (await request(`/api/files/${file.id}/download`)).blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = cleanName(file.name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export const shareFile = async (file: FileView): Promise<void> => void (await saveFile(file));
