import { Parser } from "htmlparser2";

/**
 * Turns an untrusted HTML page into plain, readable text. It is a streaming parser with fixed limits
 * (no DOM, no recursion), so a hostile page cannot exhaust memory. Invisible content is dropped, which
 * also removes the most common hiding place for instructions aimed at AI assistants.
 */

export interface PageLink {
  text: string;
  url: string;
}

export interface PageContent {
  title: string;
  description: string;
  text: string;
  links: PageLink[];
}

const MAX_HTML = 3_000_000;
const MAX_BLOCKS = 8_000;
const MAX_LINKS = 200;

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "math", "iframe", "object", "embed", "canvas", "video", "audio", "select", "button", "input", "textarea", "form", "dialog", "head"]);
const CHROME = new Set(["nav", "footer", "aside", "menu"]);
const BLOCK = new Set(["p", "div", "section", "article", "main", "header", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "pre", "blockquote", "figcaption", "dt", "dd", "table", "ul", "ol", "br", "hr", "address", "summary", "details", "caption", ...CHROME]);
const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "source", "wbr", "col", "area", "base", "embed", "track", "param"]);

interface Block {
  text: string;
  prefix: string;
  linkChars: number;
  main: boolean;
  chrome: boolean;
}

function isHidden(attributes: Record<string, string>): boolean {
  if ("hidden" in attributes || attributes["aria-hidden"] === "true") return true;
  const style = attributes.style?.replace(/\s+/g, "").toLowerCase();
  return !!style && /display:none|visibility:hidden|opacity:0(?![.\d])|font-size:0(?![.\d])|(?:left|top|text-indent):-\d{3,}/.test(style);
}

export function readHtml(html: string, baseUrl?: string): PageContent {
  const blocks: Block[] = [];
  const links = new Map<string, PageLink>();
  const stack: string[] = [];
  let title = "";
  let description = "";
  let inTitle = false;
  let skipDepth = 0;
  let mainDepth = 0;
  let chromeDepth = 0;
  let preDepth = 0;
  let current = { text: "", prefix: "", linkChars: 0 };
  let link: { url: string; text: string } | null = null;

  const flush = () => {
    const text = preDepth > 0 ? current.text.replace(/\s+$/, "") : current.text.replace(/\s+/g, " ").trim();
    if (text && blocks.length < MAX_BLOCKS) blocks.push({ text, prefix: current.prefix, linkChars: current.linkChars, main: mainDepth > 0, chrome: chromeDepth > 0 });
    current = { text: "", prefix: "", linkChars: 0 };
  };

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (name === "title" && !title) inTitle = true;
        if (name === "meta") {
          const key = (attributes.name ?? attributes.property ?? "").toLowerCase();
          if (!description && (key === "description" || key === "og:description")) description = (attributes.content ?? "").slice(0, 500);
          return;
        }
        if (VOID.has(name)) {
          if (skipDepth === 0 && (name === "br" || name === "hr")) {
            if (preDepth > 0) current.text += "\n";
            else flush();
          }
          return;
        }
        stack.push(name);
        if (skipDepth > 0 || SKIP.has(name) || isHidden(attributes)) {
          skipDepth += 1;
          return;
        }
        if (name === "td" || name === "th") {
          if (current.text.trim()) current.text += " | ";
        } else if (BLOCK.has(name)) flush();
        if (name === "main" || name === "article") mainDepth += 1;
        if (CHROME.has(name)) chromeDepth += 1;
        if (name === "pre") preDepth += 1;
        const heading = /^h([1-6])$/.exec(name);
        if (heading) current.prefix = `${"#".repeat(Number(heading[1]))} `;
        else if (name === "li") current.prefix = "- ";
        else if (name === "blockquote") current.prefix = "> ";
        if (name === "a" && attributes.href) {
          const url = resolveUrl(attributes.href, baseUrl);
          link = url ? { url, text: "" } : null;
        }
      },
      ontext(data) {
        if (inTitle) {
          title += data;
          return;
        }
        if (skipDepth > 0) return;
        current.text += data;
        if (link) {
          link.text += data;
          current.linkChars += data.trim().length;
        }
      },
      onclosetag(name) {
        if (name === "title") inTitle = false;
        if (VOID.has(name)) return;
        const top = stack.pop();
        if (skipDepth > 0) {
          skipDepth -= 1;
          return;
        }
        if (name === "a" && link) {
          const text = link.text.replace(/\s+/g, " ").trim();
          if (text && links.size < MAX_LINKS && !links.has(link.url)) links.set(link.url, { url: link.url, text: text.slice(0, 160) });
          link = null;
        }
        if (top && BLOCK.has(top)) flush();
        if (name === "main" || name === "article") mainDepth = Math.max(0, mainDepth - 1);
        if (CHROME.has(name)) chromeDepth = Math.max(0, chromeDepth - 1);
        if (name === "pre") preDepth = Math.max(0, preDepth - 1);
      },
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.write(html.slice(0, MAX_HTML));
  parser.end();
  flush();

  return { title: title.replace(/\s+/g, " ").trim().slice(0, 300), description, text: composeText(blocks), links: [...links.values()] };
}

/** Prefers the page's own <main>/<article>, then drops menus and link lists. */
function composeText(blocks: Block[]): string {
  const main = blocks.filter((block) => block.main && !block.chrome);
  const chosen = main.reduce((sum, block) => sum + block.text.length, 0) > 400 ? main : blocks.filter((block) => !block.chrome);
  const lines: string[] = [];
  for (const block of chosen) {
    const linkDensity = block.linkChars / Math.max(1, block.text.length);
    if (!block.prefix.startsWith("#") && linkDensity > 0.7 && block.text.length < 160) continue;
    const line = block.prefix + block.text;
    if (line !== lines.at(-1)) lines.push(line);
  }
  return lines.join("\n");
}

function resolveUrl(href: string, baseUrl?: string): string | null {
  try {
    const url = new URL(href, baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}
