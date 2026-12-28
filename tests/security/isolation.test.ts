import { beforeAll, describe, expect, it } from "vitest";
import { POST as decideApproval } from "@/app/api/approvals/[id]/route";
import { GET as approvals } from "@/app/api/approvals/route";
import { POST as chat } from "@/app/api/chat/route";
import { DELETE as deleteConversation, GET as conversation, PATCH as patchConversation } from "@/app/api/conversations/[id]/route";
import { GET as conversations } from "@/app/api/conversations/route";
import { POST as completeUpload } from "@/app/api/files/[id]/complete/route";
import { GET as download } from "@/app/api/files/[id]/download/route";
import { PUT as uploadPart } from "@/app/api/files/[id]/parts/[part]/route";
import { DELETE as deleteFile, GET as file } from "@/app/api/files/[id]/route";
import { GET as files, POST as startUpload } from "@/app/api/files/route";
import { DELETE as deleteMcp, PATCH as patchMcp } from "@/app/api/mcp/[id]/route";
import { DELETE as deleteMemory, PATCH as patchMemory } from "@/app/api/memories/[id]/route";
import { GET as memories, POST as addMemory } from "@/app/api/memories/route";
import { GET as providers } from "@/app/api/providers/route";
import { GET as run, POST as control } from "@/app/api/runs/[id]/route";
import { GET as runs } from "@/app/api/runs/route";
import { GET as search } from "@/app/api/search/route";
import { DELETE as deleteTodo, PATCH as patchTodo } from "@/app/api/todos/[id]/route";
import { GET as todos, POST as addTodo } from "@/app/api/todos/route";
import { getDb, useMemoryDatabase } from "@/server/db/client";
import { approvals as approvalRows, mcpServers, toolCalls } from "@/server/db/schema";
import { newId } from "@/server/ids";
import { acquireLease } from "@/server/runs/lease";
import { saveCredential } from "@/server/security/vault";
import { searchText } from "@/server/files/service";
import { call, newUser, type TestUser } from "../helpers/app";
import { upload } from "../helpers/work";

/** Asha owns everything. Ravi has an account on the same Mitra and tries to reach it. */
let asha: TestUser;
let ravi: TestUser;
const ids: Record<string, string> = {};

beforeAll(async () => {
  await useMemoryDatabase();
  asha = await newUser("Asha");
  ravi = await newUser("Ravi");
  const started = await call(chat, { token: asha.token, body: { message: "My secret plan is called Bluebird" } });
  ids.conversation = started.data.conversation.id;
  ids.run = started.data.runId;
  ids.file = (await upload(asha.id, "private.txt", "The vault code word is Bluebird. ".repeat(10))).id;
  ids.memory = (await call(addMemory, { token: asha.token, body: { content: "Likes the project name Bluebird" } })).data.id;
  ids.todo = (await call(addTodo, { token: asha.token, body: { title: "Bluebird launch" } })).data.id;
  const db = await getDb();
  ids.approval = newId("appr");
  const callId = newId("tool");
  await db.insert(toolCalls).values({ id: callId, userId: asha.id, runId: ids.run!, callId: newId("call"), name: "delete_file", input: {}, inputHash: "x", status: "awaiting_approval" });
  await db.insert(approvalRows).values({ id: ids.approval, userId: asha.id, runId: ids.run!, toolCallId: callId, tool: "delete_file", title: "Delete it", reason: "", details: [], inputHash: "x", expiresAt: new Date(Date.now() + 60_000) });
  ids.mcp = newId("mcp");
  await db.insert(mcpServers).values({ id: ids.mcp, userId: asha.id, name: "Bluebird server", url: "https://mcp.example.com", tools: [] });
  await saveCredential(asha.id, "gemini", { secret: "AIza" + "SyTESTTESTTESTTESTTESTTESTTESTTEST1" });
});

describe("another user", () => {
  const as = (options: object = {}) => ({ token: ravi.token, ...options });

  it("sees none of it in any list", async () => {
    for (const list of [conversations, files, memories, runs, todos, approvals]) {
      const answer = await call(list, as());
      expect(answer.status).toBe(200);
      expect(answer.text).not.toMatch(/bluebird/i);
      expect(Object.values(answer.data)[0]).toEqual([]);
    }
    expect((await call(search, as({ query: "?q=Bluebird" }))).data.hits).toEqual([]);
    expect(await searchText(ravi.id, "Bluebird vault code")).toEqual([]);
    expect(await searchText(ravi.id, "Bluebird vault code", { fileIds: [ids.file!] })).toEqual([]);
    const connected = await call(providers, as());
    expect(connected.data.providers.find((entry: { id: string }) => entry.id === "gemini").connected).toBe(false);
  });

  it("cannot read, change or delete anything by its id", async () => {
    const attempts = [
      () => call(conversation, as({ params: { id: ids.conversation } })),
      () => call(patchConversation, as({ method: "PATCH", params: { id: ids.conversation }, body: { title: "Mine" } })),
      () => call(deleteConversation, as({ method: "DELETE", params: { id: ids.conversation } })),
      () => call(run, as({ params: { id: ids.run } })),
      () => call(control, as({ params: { id: ids.run }, body: { action: "cancel" } })),
      () => call(file, as({ params: { id: ids.file } })),
      () => call(download, as({ params: { id: ids.file } })),
      () => call(deleteFile, as({ method: "DELETE", params: { id: ids.file } })),
      () => call(patchMemory, as({ method: "PATCH", params: { id: ids.memory }, body: { content: "Hacked" } })),
      () => call(deleteMemory, as({ method: "DELETE", params: { id: ids.memory } })),
      () => call(patchTodo, as({ method: "PATCH", params: { id: ids.todo }, body: { title: "Hacked" } })),
      () => call(deleteTodo, as({ method: "DELETE", params: { id: ids.todo } })),
      () => call(decideApproval, as({ params: { id: ids.approval }, body: { decision: "approve" } })),
      () => call(patchMcp, as({ method: "PATCH", params: { id: ids.mcp }, body: { enabled: false } })),
      () => call(deleteMcp, as({ method: "DELETE", params: { id: ids.mcp } })),
      () => call(chat, as({ body: { conversationId: ids.conversation, message: "What is the secret plan?" } })),
      () => call(chat, as({ body: { message: "Read this", fileIds: [ids.file] } })),
    ];
    for (const attempt of attempts) {
      const answer = await attempt();
      expect(answer.status, attempt.toString()).toBe(404);
      expect(answer.text).not.toMatch(/bluebird/i);
    }
  });

  it("cannot work on a task of someone else", async () => {
    expect(await acquireLease(ravi.id, ids.run!)).toBeNull();
  });

  it("cannot add content to an upload of someone else", async () => {
    const begun = await call(startUpload, { token: asha.token, body: { name: "note.txt", size: 5 } });
    const target = { params: { id: begun.data.id, part: "0" }, method: "PUT", bytes: new TextEncoder().encode("hello") };
    expect((await call(uploadPart, { ...target, token: ravi.token })).status).toBe(404);
    expect((await call(completeUpload, { method: "POST", params: { id: begun.data.id }, token: ravi.token })).status).toBe(404);
    expect((await call(uploadPart, { ...target, token: asha.token })).status).toBe(200);
  });
});

describe("the owner", () => {
  it("still has everything", async () => {
    expect((await call(conversation, { token: asha.token, params: { id: ids.conversation! } })).text).toContain("Bluebird");
    expect((await call(file, { token: asha.token, params: { id: ids.file! } })).status).toBe(200);
    expect((await call(memories, { token: asha.token })).text).toContain("Bluebird");
    expect((await call(todos, { token: asha.token })).text).toContain("Bluebird launch");
  });
});
