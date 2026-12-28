import { route } from "@/server/http/handler";
import { listTodos, toCalendar } from "@/server/todos/service";

export const GET = route({}, async ({ auth }) => new Response(toCalendar(await listTodos(auth.user.id, "open")), {
  headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="mitra-tasks.ics"', "Cache-Control": "private, no-store" },
}));
