import { dropRepeatedSources, dropRepeatedTitle, readMarkdown, runsText, type Block, type Run } from "./markdown";
import { cleanLine, formatDate, isHindi, labels, listReferences, type Reference } from "./text";
import type { DocumentSpec } from "./types";

/** A document with everything decided except how it looks. Each file format only has to draw this. */
export interface PreparedDocument {
  title: string;
  subtitle: string;
  /** Author and date. */
  byline: string;
  hindi: boolean;
  blocks: Block[];
  notes: Block[][];
  references: Reference[];
  labels: ReturnType<typeof labels>;
}

export function prepareDocument(spec: DocumentSpec): PreparedDocument {
  const title = cleanLine(spec.title) || "Document";
  const markdown = String(spec.markdown ?? "");
  const hindi = isHindi(`${title} ${markdown}`);
  const references = listReferences(spec.sources, hindi);
  const { blocks, notes } = readMarkdown(markdown, new Set(references.map((reference) => reference.id)));
  return {
    title,
    subtitle: cleanLine(spec.subtitle),
    byline: [cleanLine(spec.author), spec.date ? formatDate(spec.date, hindi) : ""].filter(Boolean).join(" · "),
    hindi,
    blocks: dropRepeatedSources(dropRepeatedTitle(blocks, title), references),
    notes,
    references,
    labels: labels(hindi),
  };
}

/** Splits runs into stretches that share a property, so that a link or a bold passage is written as one piece. */
export function groupRuns<Key extends keyof Run>(runs: Run[], key: Key): Array<{ value: Run[Key]; runs: Run[] }> {
  const groups: Array<{ value: Run[Key]; runs: Run[] }> = [];
  for (const run of runs) {
    const last = groups.at(-1);
    if (last && last.value === run[key]) last.runs.push(run);
    else groups.push({ value: run[key], runs: [run] });
  }
  return groups;
}

export { runsText };
