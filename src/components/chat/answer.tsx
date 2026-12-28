"use client";

import type { PhrasingContent, Root } from "mdast";
import { Check, Copy } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { useT } from "@/client/app-context";
import { IconButton } from "@/components/ui";
import type { Source } from "@/shared/types";

/**
 * Shows text written by the model. It can contain anything a web page told the model to write, so raw
 * HTML is never rendered, pictures are never loaded, and only ordinary links can be clicked.
 */

const safeUrl = (url: string) => (/^(https?:\/\/|mailto:|#source-\d+$)/i.test(url) ? url : "");

/** Turns "[2]" and "[1, 3]" into small links when these sources exist. */
function citations(known: Set<number>) {
  const split = (value: string): PhrasingContent[] => {
    const parts: PhrasingContent[] = [];
    let from = 0;
    for (const match of value.matchAll(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g)) {
      const ids = match[1]!.split(",").map(Number);
      if (!ids.every((id) => known.has(id))) continue;
      if (match.index > from) parts.push({ type: "text", value: value.slice(from, match.index) });
      for (const id of ids) parts.push({ type: "link", url: `#source-${id}`, children: [{ type: "text", value: String(id) }] });
      from = match.index + match[0].length;
    }
    if (from < value.length) parts.push({ type: "text", value: value.slice(from) });
    return parts;
  };
  type Node = { type: string; value?: string; children?: Node[] };
  const walk = (node: Node): void => {
    if (!node.children || node.type === "link") return;
    node.children = node.children.flatMap((child) => (child.type === "text" ? (split(child.value ?? "") as Node[]) : (walk(child), [child])));
  };
  return () => (tree: Root) => walk(tree as Node);
}

export const sourceHref = (source: Source): string | null => (source.url && /^https?:\/\//i.test(source.url) ? source.url : source.fileId ? `/files?open=${source.fileId}` : null);

function CodeBlock({ children }: ComponentProps<"pre">) {
  const t = useT();
  const block = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(block.current?.innerText ?? "");
    setCopied(true);
    setTimeout(() => setCopied(false), 1_500);
  };
  return (
    <div className="group relative my-4 rounded-xl border bg-side">
      <pre ref={block}>{children}</pre>
      <IconButton icon={copied ? Check : Copy} label={t("copy")} onClick={copy} className="absolute top-1.5 right-1.5 size-8 bg-side opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" />
    </div>
  );
}

export function Answer({ text, sources = [], live = false }: { text: string; sources?: Source[]; live?: boolean }) {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const components: Components = {
    a({ href, children }) {
      const source = href?.startsWith("#source-") ? byId.get(Number(href.slice(8))) : undefined;
      if (source) {
        const target = sourceHref(source);
        return (
          <a href={target ?? undefined} target={source.url ? "_blank" : undefined} rel="noopener noreferrer nofollow" title={source.title} className="!no-underline mx-0.5 inline-flex h-[1.35em] min-w-[1.35em] items-center justify-center rounded-[5px] bg-raise px-1 align-[0.12em] text-[0.72em] font-medium tabular-nums hover:bg-live-soft">
            {children}
          </a>
        );
      }
      return href ? <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <>{children}</>;
    },
    img: ({ src, alt }) => (typeof src === "string" && src ? <a href={src} target="_blank" rel="noopener noreferrer nofollow">{alt || src}</a> : <>{alt}</>),
    table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
    pre: CodeBlock,
  };
  return (
    <div className="answer">
      <Markdown urlTransform={safeUrl} remarkPlugins={[remarkGfm, citations(new Set(byId.keys()))]} rehypePlugins={live ? [] : [[rehypeHighlight, { detect: false }]]} components={components}>
        {text}
      </Markdown>
    </div>
  );
}
