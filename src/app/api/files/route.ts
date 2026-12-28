import { fileView, listFiles, startUpload, startUploadSchema } from "@/server/files/service";
import { route } from "@/server/http/handler";

export const GET = route({}, async ({ auth }) => ({ files: (await listFiles(auth.user.id)).map(fileView) }));
/** Announces an upload. The content follows in parts. */
export const POST = route({ body: startUploadSchema, rate: "upload" }, async ({ auth, body }) => startUpload(auth.user.id, body));
