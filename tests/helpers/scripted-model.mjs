import { createServer } from "node:http";

/**
 * A stand-in for Ollama that says exactly what a test tells it to say, so the whole app can be
 * tested without a real model. Tests queue the next answers with POST /script.
 *
 * One turn: { text?, tools?: [{ name, arguments }], delay?, status?, error? }
 * Written "{{last file id}}" or "{{last task id}}" becomes the newest id seen in the conversation.
 */

const port = Number(process.argv[2] ?? 11999);
let turns = [];
const requests = [];

const read = async (request) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fill = (value, conversation) => {
  const ids = conversation.match(/file_[A-Za-z0-9]{12,}/g) ?? [];
  const tasks = conversation.match(/todo_[A-Za-z0-9]{12,}/g) ?? [];
  return JSON.parse(JSON.stringify(value).replaceAll("{{last file id}}", ids.at(-1) ?? "file_unknown").replaceAll("{{first file id}}", ids[0] ?? "file_unknown").replaceAll("{{last task id}}", tasks.at(-1) ?? "todo_unknown"));
};

createServer(async (request, response) => {
  const json = (value, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
  if (request.url === "/api/tags") {
    return json({ models: [{ name: "scripted:1b", capabilities: ["tools", "completion", "vision"], details: { parameter_size: "1B", context_length: 32_768 } }] });
  }
  if (request.url === "/script" && request.method === "POST") {
    const body = await read(request);
    if (body.reset) { turns = []; requests.length = 0; }
    turns.push(...(body.turns ?? []));
    return json({ waiting: turns.length });
  }
  if (request.url === "/requests") return json(requests);
  if (request.url !== "/api/chat") return json({ error: "not found" }, 404);

  const body = await read(request);
  requests.push(body);
  const next = turns.shift() ?? { text: "I have nothing more to say." };
  const turn = fill(next, JSON.stringify(body.messages));
  const gone = new Promise((resolve) => response.on("close", () => resolve("gone")));
  if (await Promise.race([wait(turn.delay ?? 0), gone]) === "gone") {
    turns.unshift(next); // The app stopped waiting, for example because of a pause. It will ask again.
    return;
  }
  if (turn.status) return json({ error: turn.error ?? "scripted failure" }, turn.status);

  response.writeHead(200, { "Content-Type": "application/x-ndjson" });
  const send = (value) => response.write(`${JSON.stringify(value)}\n`);
  // A forced tool call (Ollama's "format") is answered as plain JSON text, exactly like the real server does.
  const forced = body.format && turn.tools?.[0];
  const text = forced ? JSON.stringify(forced.arguments) : (turn.text ?? "");
  for (const part of text.match(/[\s\S]{1,24}/g) ?? []) {
    send({ message: { role: "assistant", content: part } });
    await wait(turn.pace ?? 5);
  }
  if (!forced && turn.tools) send({ message: { role: "assistant", content: "", tool_calls: turn.tools.map((tool) => ({ function: { name: tool.name, arguments: tool.arguments ?? {} } })) } });
  send({ done: true, done_reason: "stop", prompt_eval_count: Math.ceil(JSON.stringify(body).length / 4), eval_count: Math.ceil(text.length / 4) + 40 });
  response.end();
}).listen(port, "127.0.0.1", () => console.log(`Scripted model on http://127.0.0.1:${port}`));
