"use client";

import type { FileView } from "@/shared/types";
import { api, request } from "./api";

export const MAX_UPLOAD_BYTES = 20_000_000;

/** Sends a file in small parts, because free hosting accepts only small requests. */
export async function uploadFile(file: File, onProgress: (share: number) => void, signal?: AbortSignal): Promise<FileView> {
  const { id, partBytes, parts } = await api<{ id: string; partBytes: number; parts: number }>("/api/files", { method: "POST", body: { name: file.name, size: file.size }, signal });
  for (let part = 0; part < parts; part += 1) {
    const body = file.slice(part * partBytes, (part + 1) * partBytes);
    for (let attempt = 0; ; attempt += 1) {
      try {
        await request(`/api/files/${id}/parts/${part}`, { method: "PUT", body, headers: { "Content-Type": "application/octet-stream" }, signal });
        break;
      } catch (error) {
        if (signal?.aborted || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
      }
    }
    onProgress(((part + 1) / parts) * 0.95);
  }
  const ready = await api<FileView>(`/api/files/${id}/complete`, { method: "POST", signal });
  onProgress(1);
  return ready;
}
