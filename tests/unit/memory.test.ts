import { beforeAll, describe, expect, it } from "vitest";
import { useMemoryDatabase } from "@/server/db/client";
import { sensitivityOf } from "@/server/memory/sensitive";
import { listMemories, recallFor, saveMemory, suggestMemory, updateMemory } from "@/server/memory/service";
import { newUser, type TestUser } from "../helpers/app";

describe("sensitive information", () => {
  it.each(["My password is Tiger@99", "मेरा पासवर्ड है tiger99", "मेरा पासवर्ड tiger99 है", "mera wifi password tiger99 hai", "OTP: 448812", "card 4111 1111 1111 1111", "Aadhaar 2345 6789 0123", "key sk-ant-api03-abcdefghijklmnopqrstu"])("%s is a secret", (text) => {
    expect(sensitivityOf(text)).toBe("secret");
  });
  it.each(["My salary is 60000", "I was diagnosed with diabetes", "PAN card ABCDE1234F", "मुझे दवा लेनी है"])("%s is private", (text) => {
    expect(sensitivityOf(text)).toBe("private");
  });
  it.each(["I prefer short answers", "Order number 1234 5678", "My sister Meera lives in Pune", "मुझे चाय पसंद है"])("%s is fine", (text) => {
    expect(sensitivityOf(text)).toBe("none");
  });
});

describe("memory", () => {
  let user: TestUser;
  beforeAll(async () => {
    await useMemoryDatabase();
    user = await newUser();
  });

  it("only becomes active when the user accepts a suggestion", async () => {
    expect(await suggestMemory(user.id, { content: "Prefers answers in Hinglish", category: "preference" })).toBe("suggested");
    let rows = await listMemories(user.id);
    expect(rows[0]).toMatchObject({ status: "proposed", source: "assistant" });
    expect(recallFor("How should you answer me?", rows, 500)).toEqual([]);
    await updateMemory(user.id, rows[0]!.id, { accept: true });
    rows = await listMemories(user.id);
    expect(recallFor("How should you answer me?", rows, 500)).toEqual(["Prefers answers in Hinglish"]);
    expect(await suggestMemory(user.id, { content: "Prefers answers in Hinglish", category: "preference" })).toBe("known");
  });

  it("does not even suggest private facts", async () => {
    expect(await suggestMemory(user.id, { content: "My salary is 60000 rupees", category: "general" })).toBe("private");
    expect((await listMemories(user.id)).some((row) => row.content.includes("salary"))).toBe(false);
  });

  it("marks private facts the user saves, and refuses secrets", async () => {
    expect(await saveMemory(user.id, { content: "I take medicine at 9 pm", category: "general" })).toMatchObject({ sensitive: true, status: "active" });
    await expect(saveMemory(user.id, { content: "wifi password is Mango@2024", category: "general" })).rejects.toMatchObject({ code: "secret_not_allowed" });
  });
});
