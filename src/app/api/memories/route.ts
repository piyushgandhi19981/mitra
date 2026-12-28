import { route } from "@/server/http/handler";
import { deleteAllMemories, listMemories, memorySchema, memoryView, saveMemory } from "@/server/memory/service";
import { audit } from "@/server/security/audit";

export const GET = route({}, async ({ auth }) => ({ memories: (await listMemories(auth.user.id)).map(memoryView) }));

export const POST = route({ body: memorySchema }, async ({ auth, body, meta }) => {
  const memory = await saveMemory(auth.user.id, body);
  await audit("memory.saved", auth.user.id, { category: memory.category }, meta);
  return memoryView(memory);
});

export const DELETE = route({}, async ({ auth, meta }) => {
  const count = await deleteAllMemories(auth.user.id);
  await audit("memory.deleted", auth.user.id, { count }, meta);
  return { count };
});
