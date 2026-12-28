import { describe, expect, it } from "vitest";
import { chatGroups, looksLikeTask, titleFrom } from "@/server/runs/intent";

describe("telling tasks and questions apart", () => {
  it.each([
    "Research the best laptops under 60000 and prepare a sourced report",
    "Compare these two contracts and make a Word document with the differences",
    "Create an Excel budget for my salary",
    "3 din ka Jaipur trip ka itinerary bana do",
    "Is CSV ka analysis karke Excel report banao",
    "मुझे बिक्री की एक रिपोर्ट बना दो",
    "भारत की अर्थव्यवस्था पर प्रेज़ेंटेशन तैयार कर दीजिए",
  ])("%s is a task", (text) => {
    expect(looksLikeTask(text, 0)).toBe(true);
  });

  it.each(["Hi", "What is GST?", "Kaise ho?", "नमस्ते", "भारत की राजधानी क्या है?", "Explain recursion simply", "kal mausam kaisa rahega"])("%s is a question", (text) => {
    expect(looksLikeTask(text, 0)).toBe(false);
  });
});

describe("tools offered for a quick question", () => {
  it("fit the question", () => {
    expect(chatGroups("कल दिल्ली का मौसम कैसा रहेगा", { files: 0, tables: false })).toContain("travel");
    expect(chatGroups("Mujhe kal 9 baje yaad dila dena", { files: 0, tables: false })).toContain("tasks");
    expect(chatGroups("What does this say?", { files: 1, tables: true })).toEqual(expect.arrayContaining(["documents", "data"]));
  });
});

describe("titles", () => {
  it("are short", () => {
    expect(titleFrom("Hello there")).toBe("Hello there");
    expect(titleFrom("word ".repeat(40)).length).toBeLessThanOrEqual(61);
  });
});
