import { words } from "./terms";

/**
 * Compares two documents without a model, so nothing can be missed or made up. Identical passages are
 * matched first, then the most similar remaining ones are paired as "changed".
 */

export interface Passage {
  location: string;
  text: string;
}

export interface Comparison {
  same: number;
  changed: Array<{ before: Passage; after: Passage; similarity: number }>;
  removed: Passage[];
  added: Passage[];
}

const MAX_PASSAGES = 4_000;
const SIMILAR = 0.5;

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** Splits sections into paragraphs, and long paragraphs into sentences. */
export function passagesOf(sections: Array<{ location: string; text: string }>): Passage[] {
  const passages: Passage[] = [];
  for (const section of sections) {
    for (const paragraph of section.text.split(/\n+/)) {
      const pieces = paragraph.length > 400 ? paragraph.split(/(?<=[.!?।])\s+(?=\S)/) : [paragraph];
      for (const piece of pieces) {
        const text = piece.replace(/\s+/g, " ").trim();
        if (text.length > 2 && passages.length < MAX_PASSAGES) passages.push({ location: section.location, text });
      }
    }
  }
  return passages;
}

export function comparePassages(before: Passage[], after: Passage[]): Comparison {
  const waiting = new Map<string, number[]>();
  after.forEach((passage, index) => {
    const key = normalize(passage.text);
    waiting.set(key, [...(waiting.get(key) ?? []), index]);
  });
  const matched = new Set<number>();
  const left: Passage[] = [];
  let same = 0;
  for (const passage of before) {
    const index = waiting.get(normalize(passage.text))?.shift();
    if (index === undefined) left.push(passage);
    else {
      matched.add(index);
      same += 1;
    }
  }
  const right = after.filter((_, index) => !matched.has(index));

  // Only passages that share words are compared, which keeps long documents fast.
  const bags = right.map((passage) => new Set(words(passage.text)));
  const byWord = new Map<string, number[]>();
  bags.forEach((bag, index) => bag.forEach((word) => byWord.set(word, [...(byWord.get(word) ?? []), index])));
  const pairs: Array<{ from: number; to: number; similarity: number }> = [];
  left.forEach((passage, from) => {
    const bag = new Set(words(passage.text));
    const shared = new Map<number, number>();
    for (const word of bag) for (const to of byWord.get(word) ?? []) shared.set(to, (shared.get(to) ?? 0) + 1);
    for (const [to, count] of shared) {
      const similarity = (2 * count) / (bag.size + bags[to]!.size);
      if (similarity >= SIMILAR) pairs.push({ from, to, similarity });
    }
  });
  pairs.sort((a, b) => b.similarity - a.similarity || a.from - b.from);

  const usedLeft = new Set<number>();
  const usedRight = new Set<number>();
  const changed: Array<Comparison["changed"][number] & { from: number }> = [];
  for (const { from, to, similarity } of pairs) {
    if (usedLeft.has(from) || usedRight.has(to)) continue;
    usedLeft.add(from);
    usedRight.add(to);
    changed.push({ from, before: left[from]!, after: right[to]!, similarity });
  }
  changed.sort((a, b) => a.from - b.from);
  return {
    same,
    changed: changed.map((pair) => ({ before: pair.before, after: pair.after, similarity: pair.similarity })),
    removed: left.filter((_, index) => !usedLeft.has(index)),
    added: right.filter((_, index) => !usedRight.has(index)),
  };
}
