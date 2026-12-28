import type { FileView } from "@shared/types";
import { api, ApiFailure, request } from "./api";
import type { PickedFile } from "./transfer";

export const MAX_UPLOAD_BYTES = 20_000_000;
export const MAX_FILES = 10;

/** Sends a file in small parts, because free hosting accepts only small requests. */
export async function uploadParts(file: PickedFile, onProgress: (share: number) => void, signal: AbortSignal): Promise<FileView> {
  const { id, partBytes, parts } = await api<{ id: string; partBytes: number; parts: number }>("/api/files", { method: "POST", body: { name: file.name, size: file.size }, signal });
  for (let part = 0; part < parts; part += 1) {
    const from = part * partBytes;
    const body = await file.read(from, Math.min(partBytes, file.size - from));
    for (let attempt = 0; ; attempt += 1) {
      try {
        await request(`/api/files/${id}/parts/${part}`, { method: "PUT", body, headers: { "Content-Type": "application/octet-stream" }, signal, timeoutMs: 120_000 });
        break;
      } catch (error) {
        const final = error instanceof ApiFailure && error.status >= 400 && error.status < 500 && error.status !== 429;
        if (signal.aborted || final || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
      }
    }
    onProgress(((part + 1) / parts) * 0.95);
  }
  const ready = await api<FileView>(`/api/files/${id}/complete`, { method: "POST", signal });
  onProgress(1);
  return ready;
}

/** A name from the server becomes a single harmless file name on the phone. */
export function cleanName(name: string): string {
  const safe = [...name].map((letter) => (letter < " " || '\\/:*?"<>|'.includes(letter) ? "_" : letter)).join("").replace(/^\.+/, "").trim();
  if (safe.length <= 120) return safe || "file";
  const ending = /\.\w{1,8}$/.exec(safe)?.[0] ?? "";
  return safe.slice(0, 120 - ending.length) + ending;
}
