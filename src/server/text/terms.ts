/**
 * Word handling for search. Works the same for English, Hindi and Hinglish, and runs in our own code
 * instead of the database so local and hosted installs return identical results.
 */

const segmenter = new Intl.Segmenter("en", { granularity: "word" });

const STOP_WORDS = new Set(
  (
    "a an the and or but if then else of in on at to for from by with about as is are was were be been being am do does did " +
    "have has had i you he she it we they me my your our their this that these those there here what which who when where why how " +
    "can could should would will shall may might not no so than too very just also into over under out up down all any some " +
    // Hinglish
    "ka ki ke ko se me mein main hai hain ho tha thi the kya kaise kab kahan kyun aur ya par pe bhi hi to toh na nahi nahin mujhe mera meri mere " +
    "aap aapka tum tumhara yeh ye woh wo is us ek kar karo karna karke raha rahi rahe wala wali " +
    // Hindi
    "का की के को से में है हैं हो था थी थे और या पर भी ही तो न नहीं यह ये वह वे इस उस एक कर करें करना करके मुझे मेरा मेरी मेरे आप आपका क्या कैसे कब कहाँ क्यों ने लिए"
  ).split(" "),
);

/** Light stemming: enough for "reports" to find "report" without mangling other languages. */
function stem(word: string): string {
  if (!/^[a-z]+$/.test(word) || word.length < 5) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(ss|us|is)$/.test(word)) return word;
  if (/(ches|shes|xes|sses|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

export function words(text: string): string[] {
  const out: string[] = [];
  for (const part of segmenter.segment(text.normalize("NFKC").toLowerCase())) {
    if (!part.isWordLike) continue;
    const word = part.segment.replace(/^['’_]+|['’_]+$/g, "").replace(/['’]s$/, "");
    if (word.length < 2 && !/\d/.test(word)) continue;
    if (word.length > 60 || STOP_WORDS.has(word)) continue;
    out.push(stem(word));
  }
  return out;
}

/** Unique terms, for the indexed `terms` column. */
export const uniqueTerms = (text: string, limit = 2_000): string[] => [...new Set(words(text))].slice(0, limit);

/** Okapi BM25 over a small candidate set that the database has already narrowed down. */
export function rank<T>(query: string, items: T[], textOf: (item: T) => string): Array<{ item: T; score: number }> {
  const wanted = [...new Set(words(query))];
  if (!wanted.length || !items.length) return [];
  const docs = items.map((item) => {
    const list = words(textOf(item));
    const counts = new Map<string, number>();
    for (const word of list) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { item, length: list.length, counts };
  });
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const k1 = 1.4;
  const b = 0.7;
  return docs
    .map((doc) => {
      let score = 0;
      for (const term of wanted) {
        const frequency = doc.counts.get(term) ?? 0;
        if (!frequency) continue;
        const containing = docs.filter((other) => other.counts.has(term)).length;
        const idf = Math.log(1 + (docs.length - containing + 0.5) / (containing + 0.5));
        score += idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * doc.length) / average)));
      }
      return { item: doc.item, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);
}

/** A short excerpt around the first matching word. */
export function excerpt(text: string, query: string, length = 220): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= length) return clean;
  const wanted = new Set(words(query));
  let hit = 0;
  for (const part of segmenter.segment(clean)) {
    if (part.isWordLike && wanted.has(stem(part.segment.toLowerCase()))) {
      hit = part.index;
      break;
    }
  }
  const start = Math.max(0, Math.min(hit - length / 3, clean.length - length));
  return `${start > 0 ? "…" : ""}${clean.slice(start, start + length).trim()}${start + length < clean.length ? "…" : ""}`;
}

/** Rough token estimate. Devanagari and other non-Latin scripts use more tokens per character. */
export function estimateTokens(text: string): number {
  let wide = 0;
  for (let index = 0; index < text.length; index += 1) if (text.charCodeAt(index) > 0x24f) wide += 1;
  return Math.ceil((text.length - wide) / 3.8 + wide / 1.6);
}

export function truncate(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, Math.max(0, length - 1)).trimEnd()}…`;
}
