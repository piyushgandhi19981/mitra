import { idParam, route } from "@/server/http/handler";
import { deleteTodo, todoPatchSchema, todoView, updateTodo } from "@/server/todos/service";

export const PATCH = route({ params: idParam, body: todoPatchSchema }, async ({ auth, params, body }) => todoView(await updateTodo(auth.user.id, params.id, body)));
export const DELETE = route({ params: idParam }, async ({ auth, params }) => deleteTodo(auth.user.id, params.id));
