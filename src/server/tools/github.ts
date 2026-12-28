import "server-only";
import { z } from "zod";
import { encodePath, github, githubText, parseRepository } from "../github/client";
import { truncate } from "../text/terms";
import { defineTool, type ToolContext, type ToolDefinition } from "./types";

/** Reading GitHub. There is deliberately no tool that writes. */

const repo = z.string().trim().min(3).max(300).describe('"owner/name" or the GitHub address');
const ref = z.string().trim().max(200).optional().describe("Branch, tag or commit; default is the main branch");
const user = z.object({ login: z.string() }).nullish().transform((value) => value?.login ?? "unknown");
const day = (value: string | null | undefined) => value?.slice(0, 10) ?? "";
const cite = (context: ToolContext, title: string, url: string) => context.addSource({ title: truncate(title, 200), kind: "github", url });

const repositoryShape = z.object({
  full_name: z.string(), html_url: z.string(), description: z.string().nullish(), default_branch: z.string(), private: z.boolean().default(false), fork: z.boolean().default(false), archived: z.boolean().default(false),
  stargazers_count: z.number().default(0), forks_count: z.number().default(0), open_issues_count: z.number().default(0), language: z.string().nullish(), topics: z.array(z.string()).default([]),
  license: z.object({ name: z.string() }).nullish(), created_at: z.string().nullish(), pushed_at: z.string().nullish(),
});
const treeShape = z.object({ truncated: z.boolean().default(false), tree: z.array(z.object({ path: z.string(), type: z.string(), size: z.number().default(0) })) });

const overview = defineTool({
  name: "github_repository",
  title: "GitHub repository",
  group: "github",
  description: "Overview of a GitHub repository: purpose, languages, activity, README and top-level files. Start here.",
  input: z.object({ repo }),
  risk: "read", repeatable: true, untrusted: true,
  async run(input, context) {
    const name = parseRepository(input.repo);
    const options = { signal: context.signal };
    const info = await github(context.userId, `/repos/${name}`, repositoryShape, options);
    const [languages, tree, commits, readme] = await Promise.all([
      github(context.userId, `/repos/${name}/languages`, z.record(z.string(), z.number()), options).catch(() => ({})),
      github(context.userId, `/repos/${name}/git/trees/${encodeURIComponent(info.default_branch)}`, treeShape, options).catch(() => null),
      github(context.userId, `/repos/${name}/commits`, z.array(z.object({ sha: z.string(), commit: z.object({ message: z.string(), author: z.object({ date: z.string() }).nullish() }) })), { ...options, query: { per_page: 5 } }).catch(() => []),
      githubText(context.userId, `/repos/${name}/readme`, options).catch(() => null),
    ]);
    const bytes = Object.values(languages).reduce((sum: number, value: number) => sum + value, 0);
    const shares = Object.entries(languages).slice(0, 6).map(([language, size]) => `${language} ${Math.round((100 * size) / bytes)}%`);
    const id = cite(context, info.full_name, info.html_url);
    const lines = [
      `[${id}] ${info.full_name}${info.private ? " (private)" : ""}${info.archived ? " (archived)" : ""}${info.fork ? " (fork)" : ""}`,
      info.description ?? "",
      `Stars ${info.stargazers_count}, forks ${info.forks_count}, open issues and pull requests ${info.open_issues_count}, licence ${info.license?.name ?? "none stated"}`,
      `Created ${day(info.created_at)}, last push ${day(info.pushed_at)}, main branch ${info.default_branch}`,
      shares.length ? `Languages: ${shares.join(", ")}` : "",
      info.topics.length ? `Topics: ${info.topics.join(", ")}` : "",
      tree ? `\nTop level:\n${tree.tree.slice(0, 80).map((entry) => `- ${entry.path}${entry.type === "tree" ? "/" : ""}`).join("\n")}` : "",
      commits.length ? `\nLatest commits:\n${commits.map((entry) => `- ${day(entry.commit.author?.date)} ${entry.sha.slice(0, 7)} ${entry.commit.message.split("\n")[0]}`).join("\n")}` : "",
      readme ? `\nREADME:\n${truncate(readme.text, 6_000)}` : "\nThere is no README.",
    ];
    return { text: lines.filter(Boolean).join("\n"), summary: info.full_name, urls: [info.html_url] };
  },
});

const listFiles = defineTool({
  name: "github_list_files",
  title: "Repository files",
  group: "github",
  description: "List all files of a repository or of one folder.",
  input: z.object({ repo, folder: z.string().max(300).default(""), ref }),
  risk: "read", repeatable: true, untrusted: true,
  async run(input, context) {
    const name = parseRepository(input.repo);
    const tree = await github(context.userId, `/repos/${name}/git/trees/${encodeURIComponent(input.ref ?? "HEAD")}`, treeShape, { signal: context.signal, query: { recursive: 1 } });
    const folder = input.folder.replace(/^\/+|\/+$/g, "");
    const found = tree.tree.filter((entry) => entry.type === "blob" && (!folder || entry.path.startsWith(`${folder}/`)));
    const shown = found.slice(0, 500);
    const note = found.length > shown.length || tree.truncated ? `\n… more files exist. Ask for a folder.` : "";
    return { text: `${found.length} files${folder ? ` in ${folder}` : ""}\n${shown.map((entry) => `${entry.path} (${entry.size < 1024 ? `${entry.size} B` : `${Math.round(entry.size / 1024)} KB`})`).join("\n")}${note}`, summary: `${found.length} files` };
  },
});

const LINES = 400;

const readFile = defineTool({
  name: "github_read_file",
  title: "Repository file",
  group: "github",
  description: "Read a file of a repository with line numbers.",
  input: z.object({ repo, path: z.string().trim().min(1).max(500), ref, from_line: z.int().min(1).default(1) }),
  risk: "read", repeatable: true, untrusted: true,
  async run(input, context) {
    const name = parseRepository(input.repo);
    const path = encodePath(input.path);
    const { text, truncated } = await githubText(context.userId, `/repos/${name}/contents/${path}`, { signal: context.signal, query: { ref: input.ref } });
    if (text.includes("\u0000")) return { text: "This is a binary file.", summary: "Binary file" };
    const lines = text.split("\n");
    const from = Math.min(input.from_line, lines.length);
    const part = lines.slice(from - 1, from - 1 + LINES);
    const url = `https://github.com/${name}/blob/${encodeURIComponent(input.ref ?? "HEAD")}/${path}`;
    const id = cite(context, `${name}: ${input.path}`, url);
    const more = from - 1 + LINES < lines.length ? `\n(More follows: from_line=${from + LINES})` : "";
    return { text: `[${id}] ${name}/${input.path}, lines ${from} to ${from + part.length - 1} of ${lines.length}${truncated ? "+" : ""}\n${part.map((line, index) => `${from + index}: ${truncate(line, 400)}`).join("\n")}${more}`, summary: `${input.path}, ${lines.length} lines`, urls: [url] };
  },
});

const search = defineTool({
  name: "github_search",
  title: "GitHub search",
  group: "github",
  description: "Search GitHub for repositories, issues and pull requests, or code. Code search needs a connected GitHub account. GitHub qualifiers work, e.g. 'language:python stars:>1000' or 'repo:owner/name is:open'.",
  input: z.object({ query: z.string().trim().min(2).max(250), kind: z.enum(["repositories", "issues", "code"]).default("repositories") }),
  risk: "read", repeatable: true, untrusted: true,
  async run(input, context) {
    const options = { signal: context.signal, query: { q: input.query, per_page: 10 } };
    let results: Array<{ title: string; url: string; text: string }>;
    if (input.kind === "repositories") {
      const reply = await github(context.userId, "/search/repositories", z.object({ items: z.array(repositoryShape) }), options);
      results = reply.items.map((item) => ({ title: item.full_name, url: item.html_url, text: `${item.stargazers_count} stars, ${item.language ?? "no main language"}, last push ${day(item.pushed_at)}\n${item.description ?? ""}` }));
    } else if (input.kind === "issues") {
      const reply = await github(context.userId, "/search/issues", z.object({ items: z.array(z.object({ title: z.string(), html_url: z.string(), state: z.string(), number: z.number(), created_at: z.string(), body: z.string().nullish() })) }), options);
      results = reply.items.map((item) => ({ title: `#${item.number} ${item.title}`, url: item.html_url, text: `${item.state}, ${day(item.created_at)}\n${truncate(item.body ?? "", 300)}` }));
    } else {
      const reply = await github(context.userId, "/search/code", z.object({ items: z.array(z.object({ path: z.string(), html_url: z.string(), repository: z.object({ full_name: z.string() }) })) }), options);
      results = reply.items.map((item) => ({ title: `${item.repository.full_name}: ${item.path}`, url: item.html_url, text: "" }));
    }
    if (!results.length) return { text: "Nothing found.", summary: "Nothing found" };
    return { text: results.map((item) => `[${cite(context, item.title, item.url)}] ${item.title}\n${item.url}\n${item.text}`).join("\n\n"), summary: `${results.length} results`, urls: results.map((item) => item.url) };
  },
});

const pullShape = z.object({
  title: z.string(), html_url: z.string(), state: z.string(), draft: z.boolean().default(false), merged: z.boolean().default(false), mergeable_state: z.string().nullish(), user, body: z.string().nullish(),
  additions: z.number().default(0), deletions: z.number().default(0), changed_files: z.number().default(0), created_at: z.string(), base: z.object({ ref: z.string() }), head: z.object({ ref: z.string(), sha: z.string() }),
});

const pullRequest = defineTool({
  name: "github_pull_request",
  title: "Pull request",
  group: "github",
  description: "Read a pull request: description, changed files with their diffs, reviews, comments and checks.",
  input: z.object({ repo, number: z.int().min(1), file: z.string().max(500).optional().describe("Only this file, with its complete diff") }),
  risk: "read", repeatable: true, untrusted: true,
  async run(input, context) {
    const name = parseRepository(input.repo);
    const base = `/repos/${name}/pulls/${input.number}`;
    const options = { signal: context.signal };
    const comment = z.object({ user, body: z.string().nullish(), path: z.string().nullish(), line: z.number().nullish() });
    const pull = await github(context.userId, base, pullShape, options);
    const [files, reviews, notes, checks] = await Promise.all([
      github(context.userId, `${base}/files`, z.array(z.object({ filename: z.string(), status: z.string(), additions: z.number(), deletions: z.number(), patch: z.string().nullish() })), { ...options, query: { per_page: 100 } }),
      github(context.userId, `${base}/reviews`, z.array(z.object({ user, state: z.string(), body: z.string().nullish() })), { ...options, query: { per_page: 30 } }).catch(() => []),
      github(context.userId, `${base}/comments`, z.array(comment), { ...options, query: { per_page: 30 } }).catch(() => []),
      github(context.userId, `/repos/${name}/commits/${encodeURIComponent(pull.head.sha)}/check-runs`, z.object({ check_runs: z.array(z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullish() })) }), { ...options, query: { per_page: 50 } }).catch(() => null),
    ]);
    const id = cite(context, `${name} #${input.number}: ${pull.title}`, pull.html_url);
    const chosen = input.file ? files.filter((file) => file.filename === input.file) : files;
    const perFile = input.file ? 30_000 : Math.max(400, Math.floor(24_000 / Math.max(chosen.length, 1)));
    const state = pull.merged ? "merged" : pull.draft ? "draft" : pull.state;
    const text = [
      `[${id}] #${input.number} ${pull.title}\n${state}, by ${pull.user}, ${day(pull.created_at)}, ${pull.head.ref} → ${pull.base.ref}\n+${pull.additions} −${pull.deletions} in ${pull.changed_files} files${pull.mergeable_state ? `, merge state: ${pull.mergeable_state}` : ""}`,
      !input.file && `Description:\n${truncate(pull.body?.trim() || "None", 4_000)}`,
      !input.file && checks?.check_runs.length && `Checks:\n${checks.check_runs.map((check) => `- ${check.name}: ${check.conclusion ?? check.status}`).join("\n")}`,
      !input.file && reviews.length && `Reviews:\n${reviews.map((review) => `- ${review.user}: ${review.state}${review.body ? ` – ${truncate(review.body, 400)}` : ""}`).join("\n")}`,
      !input.file && notes.length && `Comments on the code:\n${notes.map((note) => `- ${note.user}, ${note.path}${note.line ? `:${note.line}` : ""}: ${truncate(note.body ?? "", 400)}`).join("\n")}`,
      `Changes:\n${chosen.map((file) => `### ${file.filename} (${file.status}, +${file.additions} −${file.deletions})\n${truncate(file.patch ?? "(no text diff)", perFile)}`).join("\n\n") || "This file is not part of the pull request."}`,
    ];
    return { text: text.filter(Boolean).join("\n\n"), summary: `#${input.number}: ${pull.changed_files} files, +${pull.additions} −${pull.deletions}`, urls: [pull.html_url] };
  },
});

const issueShape = z.object({ number: z.number(), title: z.string(), html_url: z.string(), state: z.string(), user, body: z.string().nullish(), comments: z.number().default(0), created_at: z.string(), labels: z.array(z.union([z.string(), z.object({ name: z.string().nullish() }).transform((label) => label.name ?? "")])).default([]), pull_request: z.unknown().optional() });

const issues = defineTool({
  name: "github_issues",
  title: "Issues",
  group: "github",
  description: "List the issues of a repository, or read one issue with its comments.",
  input: z.object({ repo, number: z.int().min(1).optional(), state: z.enum(["open", "closed", "all"]).default("open"), labels: z.string().max(200).optional().describe("Comma-separated") }),
  risk: "read", repeatable: true, untrusted: true,
  async run(input, context) {
    const name = parseRepository(input.repo);
    const options = { signal: context.signal };
    if (input.number) {
      const [issue, comments] = await Promise.all([
        github(context.userId, `/repos/${name}/issues/${input.number}`, issueShape, options),
        github(context.userId, `/repos/${name}/issues/${input.number}/comments`, z.array(z.object({ user, body: z.string().nullish(), created_at: z.string() })), { ...options, query: { per_page: 50 } }),
      ]);
      const id = cite(context, `${name} #${issue.number}: ${issue.title}`, issue.html_url);
      return {
        text: `[${id}] #${issue.number} ${issue.title}\n${issue.state}, by ${issue.user}, ${day(issue.created_at)}\n\n${truncate(issue.body ?? "", 6_000)}\n\n${comments.map((entry) => `${entry.user} (${day(entry.created_at)}): ${truncate(entry.body ?? "", 1_200)}`).join("\n\n")}`,
        summary: `#${issue.number}, ${comments.length} comments`, urls: [issue.html_url],
      };
    }
    const list = await github(context.userId, `/repos/${name}/issues`, z.array(issueShape), { ...options, query: { state: input.state, labels: input.labels, per_page: 50 } });
    const found = list.filter((issue) => !issue.pull_request).slice(0, 30);
    if (!found.length) return { text: "No issues found.", summary: "No issues" };
    const id = cite(context, `${name}: issues`, `https://github.com/${name}/issues`);
    return { text: `[${id}] Issues of ${name}\n${found.map((issue) => `- #${issue.number} ${issue.title} (${issue.state}, ${day(issue.created_at)}, ${issue.comments} comments${issue.labels.length ? `, ${issue.labels.join(", ")}` : ""})`).join("\n")}`, summary: `${found.length} issues`, urls: found.map((issue) => issue.html_url) };
  },
});

export const githubTools: ToolDefinition[] = [overview, listFiles, readFile, search, pullRequest, issues];
