import { deleteFile, fileView, getFile, previewFile } from "@/server/files/service";
import { idParam, route } from "@/server/http/handler";
import { audit } from "@/server/security/audit";

export const GET = route({ params: idParam }, async ({ auth, params }) => ({ file: fileView(await getFile(auth.user.id, params.id)), preview: await previewFile(auth.user.id, params.id) }));

export const DELETE = route({ params: idParam }, async ({ auth, params, meta }) => {
  const file = await getFile(auth.user.id, params.id);
  await deleteFile(auth.user.id, file.id);
  await audit("file.deleted", auth.user.id, { name: file.name }, meta);
});
