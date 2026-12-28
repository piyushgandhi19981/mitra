import { AppError } from "@/server/errors";
import { fileView, finishUpload } from "@/server/files/service";
import { idParam, route } from "@/server/http/handler";
import { audit } from "@/server/security/audit";

export const maxDuration = 300;

export const POST = route({ params: idParam, rate: "upload" }, async ({ auth, params, meta }) => {
  try {
    return fileView(await finishUpload(auth.user.id, params.id));
  } catch (error) {
    if (error instanceof AppError) await audit("file.rejected", auth.user.id, { reason: error.message }, meta);
    throw error;
  }
});
