import { exportAccount } from "@/server/account/export";
import { route } from "@/server/http/handler";
import { audit } from "@/server/security/audit";

export const maxDuration = 300;

const PIECE = 256 * 1024;

/** All data of the user as a ZIP file. Sent as a stream, because larger answers are cut off on Vercel otherwise. */
export const POST = route({ rate: "export" }, async ({ auth, meta }) => {
  const archive = await exportAccount(auth.user);
  await audit("account.exported", auth.user.id, { bytes: archive.length }, meta);
  let position = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (position >= archive.length) return controller.close();
      controller.enqueue(archive.subarray(position, position + PIECE));
      position += PIECE;
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="mitra-export.zip"', "Cache-Control": "private, no-store" } });
});
