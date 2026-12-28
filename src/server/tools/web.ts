import "server-only";
import { z } from "zod";
import { AppError } from "../errors";
import { extractFile } from "../files/extract";
import { searchPapers } from "../integrations/open-data";
import { extractPage, searchWeb } from "../integrations/search";
import { userAgent } from "../integrations/http";
import { searchWikipedia } from "../integrations/wikipedia";
import { safeFetch } from "../security/safe-fetch";
import { readHtml } from "../text/html";
import { truncate } from "../text/terms";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** Finding and reading things on the public internet. */

const PART_CHARS = 12_000;

const cite = (context: ToolContext, title: string, url: string) => context.addSource({ title: truncate(title, 200), kind: "web", url });

const webSearch = defineTool({
  name: "web_search",
  title: "Web search",
  group: "web",
  description: "Search the web. Returns titles, addresses and short snippets. Use specific queries and open the best results with read_webpage.",
  input: z.object({
    query: z.string().trim().min(2).max(400).describe("What to search for, in a few precise words"),
    topic: z.enum(["general", "news", "finance"]).default("general"),
    time_range: z.enum(["day", "week", "month", "year"]).optional().describe("Only for recent information"),
    sites: z.array(z.string().max(100)).max(5).default([]).describe("Limit to these domains, e.g. ['who.int']"),
  }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const outcome = await searchWeb(context.userId, { query: input.query, limit: 6, topic: input.topic, timeRange: input.time_range, domains: input.sites.length ? input.sites : undefined }, context.signal);
    if (!outcome.results.length) return { text: "No results. Try other words.", summary: "No results" };
    const lines = outcome.results.map((result) => {
      const id = cite(context, result.title, result.url);
      return `[${id}] ${result.title}${result.publishedAt ? ` (${result.publishedAt.slice(0, 16)})` : ""}\n${result.url}\n${truncate(result.snippet, 500)}`;
    });
    if (outcome.engine === "wikipedia") lines.unshift("The free web search allowance is used up for now. These results are from Wikipedia only. Mention this to the user if it matters.");
    return { text: lines.join("\n\n"), summary: `${outcome.results.length} results for “${truncate(input.query, 60)}”`, urls: outcome.results.map((result) => result.url) };
  },
});

const readWebpage = defineTool({
  name: "read_webpage",
  title: "Web page",
  group: "web",
  description: "Open a web page or online PDF and read its text. Use addresses from search results, from the user or from pages you opened.",
  input: z.object({
    url: z.url({ protocol: /^https?$/ }).max(2_000),
    part: z.int().min(1).max(50).default(1).describe("Long pages come in parts"),
  }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async approval(input, context) {
    if (await context.urlOrigin(input.url)) return null;
    return {
      title: "Open a web address",
      reason: "Mitra wants to open an address that did not come from you, a search or a page it has read.",
      details: [{ label: "Address", value: input.url }],
    };
  },
  async run(input, context) {
    const page = await openPage(input.url, context);
    const parts = Math.max(1, Math.ceil(page.text.length / PART_CHARS));
    const part = Math.min(input.part, parts);
    const id = cite(context, page.title, page.url);
    const text = page.text.slice((part - 1) * PART_CHARS, part * PART_CHARS);
    return {
      text: `[${id}] ${page.title}\n${page.url}${parts > 1 ? `\nPart ${part} of ${parts}` : ""}\n\n${text}`,
      summary: `Read ${truncate(page.title, 80)}`,
      urls: [page.url, ...page.links],
    };
  },
});

interface Page {
  title: string;
  url: string;
  text: string;
  links: string[];
}

async function openPage(url: string, context: ToolContext): Promise<Page> {
  let problem: AppError;
  try {
    const page = await fetchPage(url, context.signal);
    if (page.text.length > 200) return page;
    problem = new AppError("failed", "This page has no readable text. It may need a login or only work in a browser.");
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    problem = error;
  }
  // Some sites refuse servers. The search service has its own copy, but it only gets addresses it already knows.
  if (problem.code !== "blocked_address" && (await context.urlOrigin(url)) === "search") {
    const text = await extractPage(context.userId, url, context.signal);
    if (text) return { title: /^#\s+(.+)$/m.exec(text)?.[1]?.trim() || new URL(url).hostname, url, text, links: [] };
  }
  throw problem;
}

async function fetchPage(url: string, signal: AbortSignal): Promise<Page> {
  const response = await safeFetch(url, {
    signal, maxBytes: 8_000_000,
    headers: { "User-Agent": userAgent(), Accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5", "Accept-Language": "en,hi;q=0.8" },
  });
  if (response.status >= 400) throw new AppError(response.status >= 500 ? "unreachable" : "failed", `The site answered with error ${response.status}. Try another source.`, 502);
  const type = response.contentType.toLowerCase();
  const name = decodeURIComponent(new URL(response.url).pathname.split("/").pop() || new URL(response.url).hostname);
  if (type.includes("pdf") || response.body.subarray(0, 5).toString("latin1") === "%PDF-") {
    if (response.truncated) throw new AppError("failed", "This PDF is too large to read directly. Ask the user to upload it.");
    const { sections } = await extractFile(response.body, "pdf");
    return { title: name, url: response.url, text: sections.map((section) => `(${section.location})\n${section.text}`).join("\n\n"), links: [] };
  }
  const text = decode(response.body, type);
  if (type.includes("html") || /^\s*<(!doctype|html)/i.test(text)) {
    const page = readHtml(text, response.url);
    return { title: page.title || name, url: response.url, text: page.text, links: page.links.map((link) => link.url) };
  }
  if (/^(text\/|application\/(json|xml|[a-z.+-]+\+(json|xml)))/.test(type) || !type) return { title: name, url: response.url, text, links: [] };
  throw new AppError("failed", "This is not a page or document Mitra can read.");
}

function decode(body: Buffer, contentType: string): string {
  const declared = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2_048).toString("latin1"))?.[1];
  try {
    return new TextDecoder(declared ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

const wikipedia = defineTool({
  name: "search_wikipedia",
  title: "Wikipedia",
  group: "web",
  description: "Look up background facts, definitions, people, places and history on Wikipedia.",
  input: z.object({ query: z.string().trim().min(2).max(280), language: z.enum(["en", "hi"]).default("en") }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const articles = await searchWikipedia(input.query, input.language, 4, context.signal);
    if (!articles.length) return { text: "Nothing found.", summary: "Nothing found" };
    const text = articles.map((article) => `[${cite(context, `${article.title} – Wikipedia`, article.url)}] ${article.title}\n${article.url}\n${article.summary}`).join("\n\n");
    return { text, summary: articles.map((article) => article.title).join(", "), urls: articles.map((article) => article.url) };
  },
});

const papers = defineTool({
  name: "search_papers",
  title: "Research papers",
  group: "web",
  description: "Find scientific papers with abstracts and citation counts. Use it for studies, evidence and academic topics.",
  input: z.object({ query: z.string().trim().min(3).max(300), from_year: z.int().min(1900).max(2100).optional() }),
  risk: "read",
  repeatable: true,
  untrusted: true,
  async run(input, context) {
    const found = await searchPapers(input.query, { limit: 8, fromYear: input.from_year }, context.signal);
    if (!found.length) return { text: "No papers found. Try broader words.", summary: "No papers found" };
    const text = found.map((paper) => {
      const id = cite(context, paper.title, paper.url);
      const authors = paper.authors.slice(0, 3).join(", ") + (paper.authors.length > 3 ? " et al." : "");
      return `[${id}] ${paper.title} (${[authors, paper.venue, paper.year].filter(Boolean).join(", ")}; cited ${paper.citations}×)\n${paper.openAccess ?? paper.url}\n${truncate(paper.abstract || "No abstract available.", 700)}`;
    });
    return { text: text.join("\n\n"), summary: `${found.length} papers`, urls: found.flatMap((paper) => [paper.url, ...(paper.openAccess ? [paper.openAccess] : [])]) };
  },
});

export const webTools: ToolDefinition[] = [webSearch, readWebpage, wikipedia, papers];
