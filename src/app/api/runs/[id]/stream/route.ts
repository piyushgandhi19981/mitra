import { getDeadline } from "@vercel/functions";
import { after } from "next/server";
import { idParam, route } from "@/server/http/handler";
import { getRun } from "@/server/runs/control";
import { streamRun } from "@/server/runs/stream";

/** The longest a function may run on Vercel's free plan. Longer tasks continue in a new request. */
export const maxDuration = 300;

/** Works on the run and reports progress as one JSON object per line. */
export const POST = route({ params: idParam, rate: "stream" }, async ({ request, auth, params }) => {
  await getRun(auth.user.id, params.id);
  const stream = streamRun({ userId: auth.user.id, runId: params.id, signal: request.signal, deadline: getDeadline(), keepAlive: (work) => after(() => work) });
  return new Response(stream, {
    // Declared as an event stream because hosting platforms then pass every line on at once.
    headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no" },
  });
});
