import { idParam, route } from "@/server/http/handler";
import { deleteMemory, memoryPatchSchema, memoryView, updateMemory } from "@/server/memory/service";
import { audit } from "@/server/security/audit";

export const PATCH = route({ params: idParam, body: memoryPatchSchema }, async ({ auth, params, body, meta }) => {
  const memory = await updateMemory(auth.user.id, params.id, body);
  if (body.accept) await audit("memory.saved", auth.user.id, { category: memory.category }, meta);
  return memoryView(memory);
});

export const DELETE = route({ params: idParam }, async ({ auth, params, meta }) => {
  await deleteMemory(auth.user.id, params.id);
  await audit("memory.deleted", auth.user.id, { count: 1 }, meta);
});
