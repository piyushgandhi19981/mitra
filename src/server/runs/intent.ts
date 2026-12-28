import type { ToolGroup } from "../tools/types";

/**
 * Decides whether a message in "auto" mode is a quick question or a task worth planning.
 * It is a word list on purpose: instant, free and predictable. When it guesses "chat" and the
 * request turns out to be bigger, the model can still switch to a plan by itself.
 */

const DELIVERABLE = /\b(reports?|presentations?|slides?|decks?|ppt|pptx|powerpoint|spreadsheets?|excel|xlsx|csv|pdf|docx|word (file|document)|documents?|itinerar(y|ies)|roadmap|proposal|checklist|cheat ?sheet|dashboard|brief|summary of (these|the|all|my))\b/i;
const WORK = /\b(research|analy[sz]e|compare|investigate|prepare|plan (a|an|my|the|our)|create|build|generate|make|draft|design|organi[sz]e|review|audit|debug|summari[sz]e)\b/i;
const HINGLISH_WORK = /\b(bana ?(do|de|dijiye|ke do|kar do|na hai)|banao|banaiye|tai?yy?ar kar(o|do|na|ke)?|research kar(o|do|na|ke)?|compare kar(o|do|na|ke)?|analy[sz]e kar(o|do|na|ke)?|plan (bana|kar)(o|do|na)?|likh ?(do|ke do|dijiye)|nikal ?(do|ke do))\b/i;
const HINDI_DELIVERABLE = /रिपोर्ट|प्रेज़?ेंटेशन|प्रस्तुति|स्लाइड|एक्सेल|स्प्रेडशीट|पीडीएफ|दस्तावेज़?/;
const HINDI_WORK = /बना(ओ|इए|कर|\s?दो|\s?दीजिए|ना है)|तैयार कर|रिसर्च|शोध|तुलना|विश्लेषण|योजना|लिख(िए|\s?दो|\s?दीजिए|\s?कर दो)/;
const SEQUENCE = /\b(and then|then|after that|finally|step by step|uske baad|phir)\b|उसके बाद|फिर/i;
const QUESTION = /^(what|who|when|where|why|how|is|are|do|does|did|can|could|should|which|kya|kaun|kab|kahan|kyun|kyon|kaise|kitna|kitne)\b|^(क्या|कौन|कब|कहाँ|कहां|क्यों|कैसे|कितना|कितने)/i;

export function looksLikeTask(text: string, files: number): boolean {
  const message = text.trim();
  let score = 0;
  if (DELIVERABLE.test(message) || HINDI_DELIVERABLE.test(message)) score += 2;
  if (WORK.test(message) || HINGLISH_WORK.test(message) || HINDI_WORK.test(message)) score += 1;
  if (SEQUENCE.test(message)) score += 1;
  if (message.length > 280) score += 1;
  if (files > 1) score += 1;
  if (QUESTION.test(message) && message.length < 160) score -= 1;
  if (message.length < 25) score -= 1;
  return score >= 2;
}

/** A short title for the sidebar, made from the first message. */
export function titleFrom(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= 60) return line || "New chat";
  const cut = line.slice(0, 60);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).trimEnd()}…`;
}

const GROUP_HINTS: Array<[ToolGroup, RegExp]> = [
  ["github", /github|\b(repo(sitory)?|pull request|\bpr\b|commit|branch|issue)s?\b/i],
  ["code", /\b(code|function|bug|error|exception|stack ?trace|script|regex|typescript|javascript|python|java|sql|calculate|compute|percent|emi|interest)\b|[{};]\s*$|\d\s*[-+*/%^]\s*\d/im],
  ["data", /\b(csv|excel|xlsx|table|rows?|columns?|average|total|sum|data)\b/i],
  ["travel", /\b(weather|mausam|trip|travel|visit|hotel|flight|train|itinerary|temperature|rain|baarish|currency|convert|usd|inr|eur|rupees?|dollars?|holiday|chutti|festival)\b|मौसम|यात्रा|घूम|छुट्टी|बारिश|रुपये|त्योहार/i],
  ["tasks", /\b(tasks?|to-?dos?|remind(er)?s?|deadline|yaad dila|kaam|schedule)\b|याद दिला|काम|कार्य/i],
  ["files", DELIVERABLE],
  ["files", /\b(delete|remove|hata ?(o|do|dijiye)|mita ?(o|do|dijiye))\b|हटा|मिटा|डिलीट/i],
];

/** Tool groups worth offering for a quick question. A short list keeps free models fast and accurate. */
export function chatGroups(text: string, context: { files: number; tables: boolean }): ToolGroup[] {
  const groups = new Set<ToolGroup>(["web", "memory"]);
  if (context.files) groups.add("documents");
  if (context.tables) groups.add("data");
  for (const [group, hint] of GROUP_HINTS) if (hint.test(text)) groups.add(group);
  return [...groups];
}
