import { getFile, PART_BYTES, readPart } from "@/server/files/service";
import { idParam, route } from "@/server/http/handler";

/** Sends the file as a download only. Browsers may never display it as a page of this site. */
export const GET = route({ params: idParam }, async ({ auth, params }) => {
  const file = await getFile(auth.user.id, params.id);
  const parts = Math.ceil(file.size / PART_BYTES);
  let position = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const part = position < parts ? await readPart(file.id, position) : null;
      position += 1;
      if (part) controller.enqueue(new Uint8Array(part));
      else controller.close();
    },
  });
  const plain = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return new Response(stream, {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.size),
      "Content-Disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});

/** Without this, a HEAD request would read the whole file from the database. */
export const HEAD = route({ params: idParam }, async ({ auth, params }) => {
  const file = await getFile(auth.user.id, params.id);
  return new Response(null, { headers: { "Content-Type": file.mime, "Content-Length": String(file.size), "Cache-Control": "private, no-store" } });
});
