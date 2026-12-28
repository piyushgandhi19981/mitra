import type { Definition, List, Nodes, PhrasingContent, Root, RootContent, Table } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { memo, useMemo, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import type { Source } from "@shared/types";
import { useT } from "@/lib/i18n";
import { openLink, safeUrl } from "@/lib/links";
import { FONT, useColors } from "@/lib/theme";
import { Icon, Span, Txt } from "./ui";

/**
 * Shows text written by the model. It can contain anything a web page told the model to write, so raw
 * HTML appears as plain text, pictures are never loaded, and only http and https links can be opened.
 */
export const Answer = memo(function Answer({ text, sources = [] }: { text: string; sources?: Source[] }) {
  const tree = useMemo(() => fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }), [text]);
  const links = useMemo(() => definitions(tree), [tree]);
  const byId = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);
  return <View style={{ gap: 12 }}><Blocks nodes={tree.children} context={{ links, byId }} /></View>;
});

interface Context {
  links: Map<string, string>;
  byId: Map<number, Source>;
}

function definitions(root: Root): Map<string, string> {
  const found = root.children.filter((node): node is Definition => node.type === "definition");
  return new Map(found.map((node) => [node.identifier, node.url]));
}

const plain = (node: Nodes): string => ("value" in node ? node.value : "children" in node ? node.children.map((child) => plain(child as Nodes)).join("") : "");

function Blocks({ nodes, context }: { nodes: RootContent[]; context: Context }) {
  return nodes.map((node, index) => <Block key={index} node={node} context={context} />);
}

const HEADING = [20, 18, 16, 15, 15, 15];

function Block({ node, context }: { node: RootContent; context: Context }): ReactNode {
  const c = useColors();
  switch (node.type) {
    case "paragraph":
      return <Txt selectable style={{ lineHeight: 23.5 }}><Inline nodes={node.children} context={context} /></Txt>;
    case "heading":
      return <Txt accessibilityRole="header" weight="semibold" size={HEADING[node.depth - 1]} style={{ marginTop: 6 }}><Inline nodes={node.children} context={context} /></Txt>;
    case "list":
      return <Points list={node} context={context} />;
    case "code":
      return (
        <ScrollView horizontal style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12, backgroundColor: c.side }} contentContainerStyle={{ padding: 13 }}>
          <Txt selectable size={13} style={{ fontFamily: FONT.mono }}>{node.value}</Txt>
        </ScrollView>
      );
    case "blockquote":
      return <View style={{ borderLeftWidth: 3, borderLeftColor: c.lineStrong, paddingLeft: 13, gap: 8 }}><Blocks nodes={node.children} context={context} /></View>;
    case "table":
      return <Grid table={node} context={context} />;
    case "thematicBreak":
      return <View style={{ height: 1, backgroundColor: c.line, marginVertical: 6 }} />;
    case "footnoteDefinition":
      return <View style={{ opacity: 0.8 }}><Blocks nodes={node.children} context={context} /></View>;
    case "html":
      return <Txt selectable tone="muted">{node.value}</Txt>;
    default:
      return null;
  }
}

function Points({ list, context }: { list: List; context: Context }) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      {list.children.map((item, index) => (
        <View key={index} style={{ flexDirection: "row", gap: 9 }}>
          {typeof item.checked === "boolean" ? (
            <View style={{ paddingTop: 4 }}><Icon name={item.checked ? "check-square" : "square"} size={16} /></View>
          ) : list.ordered ? (
            <Txt tone="muted" style={{ minWidth: 20, textAlign: "right", lineHeight: 23.5 }}>{(list.start ?? 1) + index}.</Txt>
          ) : (
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: c.faint, marginTop: 10, marginHorizontal: 5 }} />
          )}
          <View style={{ flex: 1, gap: 6 }}><Blocks nodes={item.children} context={context} /></View>
        </View>
      ))}
    </View>
  );
}

/** Columns are as wide as their longest text needs, within limits. Wide tables scroll sideways. */
function Grid({ table, context }: { table: Table; context: Context }) {
  const c = useColors();
  const [head] = table.children;
  const widths = (head?.children ?? []).map((_, column) => {
    const longest = Math.max(...table.children.map((row) => (row.children[column] ? plain(row.children[column]).length : 0)));
    return Math.min(240, Math.max(72, longest * 7.6 + 26));
  });
  return (
    <ScrollView horizontal style={{ borderWidth: 1, borderColor: c.line, borderRadius: 12 }}>
      <View>
        {table.children.map((row, index) => (
          <View key={index} style={{ flexDirection: "row", backgroundColor: index === 0 ? c.side : c.canvas, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: c.line }}>
            {widths.map((width, column) => (
              <View key={column} style={{ width, paddingHorizontal: 12, paddingVertical: 8 }}>
                <Txt size={14} weight={index === 0 ? "semibold" : "regular"} style={{ textAlign: table.align?.[column] ?? "left" }}><Inline nodes={row.children[column]?.children ?? []} context={context} /></Txt>
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function Inline({ nodes, context }: { nodes: PhrasingContent[]; context: Context }) {
  return nodes.map((node, index) => <Phrase key={index} node={node} context={context} />);
}

function Phrase({ node, context }: { node: PhrasingContent; context: Context }): ReactNode {
  const c = useColors();
  switch (node.type) {
    case "text":
      return <WithCitations text={node.value} context={context} />;
    case "strong":
      return <Span weight="semibold"><Inline nodes={node.children} context={context} /></Span>;
    case "emphasis":
      return <Span style={{ fontStyle: "italic" }}><Inline nodes={node.children} context={context} /></Span>;
    case "delete":
      return <Span style={{ textDecorationLine: "line-through" }}><Inline nodes={node.children} context={context} /></Span>;
    case "inlineCode":
      return <Span style={{ fontFamily: FONT.mono, fontSize: 13, backgroundColor: c.raise }}>{node.value}</Span>;
    case "break":
      return "\n";
    case "link":
      return <WebLink url={node.url}><Inline nodes={node.children} context={context} /></WebLink>;
    case "linkReference":
      return <WebLink url={context.links.get(node.identifier)}><Inline nodes={node.children} context={context} /></WebLink>;
    case "image":
      return <WebLink url={node.url}>{node.alt || node.url}</WebLink>;
    case "imageReference":
      return node.alt ?? "";
    case "footnoteReference":
      return ` (${node.identifier})`;
    case "html":
      return node.value;
  }
}

function WebLink({ url, children }: { url: string | undefined; children: ReactNode }) {
  const t = useT();
  const safe = safeUrl(url);
  if (!safe) return children;
  return <Span accessibilityRole="link" onPress={() => openLink(safe, t)} style={{ textDecorationLine: "underline" }}>{children}</Span>;
}

/** Turns "[2]" and "[1, 3]" into small links when these sources exist. */
function WithCitations({ text, context }: { text: string; context: Context }): ReactNode {
  const c = useColors();
  const t = useT();
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(/\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g)) {
    const cited = match[1]!.split(",").map((id) => context.byId.get(Number(id)));
    if (!cited.every((source) => source !== undefined)) continue;
    parts.push(text.slice(from, match.index));
    for (const source of cited) {
      const url = safeUrl(source.url);
      parts.push(
        <Span key={`${match.index}-${source.id}`} accessibilityRole={url ? "link" : undefined} accessibilityLabel={source.title} weight="medium" onPress={url ? () => openLink(url, t) : undefined} style={{ fontSize: 11.5, color: c.muted, backgroundColor: c.raise }}>{`\u00a0${source.id}\u00a0`}</Span>,
        "\u200a",
      );
    }
    from = match.index + match[0].length;
  }
  if (!parts.length) return text;
  return [...parts, text.slice(from)];
}
