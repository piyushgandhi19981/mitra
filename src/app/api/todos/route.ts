import { route } from "@/server/http/handler";
import { createTodos, listTodos, todoSchema, todoView } from "@/server/todos/service";

export const GET = route({}, async ({ auth }) => ({ todos: (await listTodos(auth.user.id)).map(todoView) }));
export const POST = route({ body: todoSchema }, async ({ auth, body }) => todoView((await createTodos(auth.user.id, [body]))[0]!));
