import { z } from "zod";
import { PART_BYTES, savePart } from "@/server/files/service";
import { idParam, readLimited, route } from "@/server/http/handler";

const params = idParam.extend({ part: z.coerce.number().int().min(0).max(50) });

export const PUT = route({ params, rate: "upload" }, async ({ request, auth, params }) => {
  await savePart(auth.user.id, params.id, params.part, await readLimited(request, PART_BYTES));
});
