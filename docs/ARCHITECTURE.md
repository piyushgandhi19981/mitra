# Architecture

Mitra is one Next.js application with clearly separated modules, plus a small phone app that uses the same API. There are no extra servers, queues or paid services.

```mermaid
flowchart LR
  Web[Web app] --> API[API routes]
  Phone[Android app] --> API
  API --> Auth[Sign-in and sessions]
  API --> Chat[Chat service]
  API --> Engine[Task engine]
  Engine --> Gateway[AI gateway]
  Gateway --> Quota[Quota manager]
  Gateway --> Guard[Free-only guard]
  Guard --> Models[(Free AI providers or Ollama)]
  Engine --> Tools[Tool registry]
  Tools --> Approvals[Approvals]
  Tools --> Files[File processing]
  Tools --> Memory[Memory]
  Tools --> Outside[(Web, GitHub, weather, MCP servers)]
  Chat --> DB[(PostgreSQL)]
  Engine --> DB
  Files --> DB
```

## Modules

| Module | Folder | Job |
|---|---|---|
| Chat | `src/server/chat` | Conversations and messages |
| Task engine | `src/server/runs` | Plans, carries out, pauses, resumes and finishes tasks |
| AI gateway | `src/server/gateway` | One interface for all models, with quota manager and free-only guard |
| Tools | `src/server/tools` | The tool registry and all built-in tools |
| Files | `src/server/files` | Checks uploads, reads documents, creates Word, PDF, PowerPoint and Excel |
| Memory | `src/server/memory` | Memories, sensitive-data check and search in old chats |
| Approvals | `src/server/runs/tool-runner.ts`, `control.ts` | Asks before anything consequential and remembers the decision |
| Usage | `src/server/usage`, `gateway/quota.ts` | Counts requests and tokens per model |
| Sign-in | `src/server/auth` | Accounts, passwords and sessions |
| Security | `src/server/security` | Encryption, safe web access, rate limits, activity log |
| Connections | `src/server/github`, `src/server/mcp`, `src/server/integrations` | GitHub (reading only), MCP servers, search, weather, holidays |

`src/app/api` contains only thin routes: they check the sign-in and the input, then call a module. `src/components` is the interface, `src/i18n` all texts in three languages, and `src/shared/types.ts` the contract between server, website and phone app.

## How a task runs

1. **Understand and plan.** The model writes down the goal, its assumptions and up to 7 steps.
2. **Work.** For each step it picks tools. Every input is checked before a tool runs.
3. **Ask.** A consequential action stops the task until you decide. An approval counts once, for exactly the action you saw, and for 24 hours.
4. **Recover.** Temporary errors are tried again. Other errors go back to the model, which looks for another way. If a model is unavailable, the next free one takes over.
5. **Deliver.** The answer lists the files and the sources that were used.

### Why nothing gets lost

Every step, tool call and result is written to the database before the next one starts. Only one process may work on a task at a time. It holds a *lease* that it renews every few seconds. If the process dies, the lease runs out and the next visit continues the task. Lookups are simply repeated. An action that may already have happened is not repeated; Mitra checks the state first.

Small models sometimes repeat themselves or state numbers they made up. So a call that would create the same file again gets the earlier result instead, and the spreadsheet tool tells the model the real totals of the finished file.

This also solves the time limit on Vercel's free plan (300 seconds per request). Shortly before the limit, Mitra saves its state and the open page starts the next request.

## Data

PostgreSQL holds everything, including files (in parts of 3 MB, up to 250 MB for the owner and 50 MB for everyone else online).

- **Online:** Neon's free plan.
- **On your computer:** [PGlite](https://pglite.dev), a complete PostgreSQL that runs inside Mitra and needs no installation.

The tables are created automatically on the first start (`src/server/db/migrations.ts`).

## Adding a tool

Write it with `defineTool` and add it to a list in `src/server/tools/registry.ts`:

```ts
const rollDice = defineTool({
  name: "roll_dice",
  title: "Dice",
  group: "code",
  description: "Roll dice when the user wants a random number.",
  input: z.object({ sides: z.int().min(2).max(100).default(6) }),
  risk: "read", // "consequential" tools always ask the user first
  repeatable: true,
  async run({ sides }) {
    const value = 1 + Math.floor(Math.random() * sides);
    return { text: `Rolled ${value}`, summary: String(value) };
  },
});
```

Input checks, approvals, time limits, retries and the activity view come with it. Tools can also be added without code: connect an MCP server in **Settings → Tools**.

## Adding an AI provider

Check its official pricing, limits and terms first and note them in `docs/PROVIDERS.md`. Then add it to `gateway/catalog.ts` (models and limits), `gateway/providers.ts` (how to call it), `gateway/guard.ts` (what is allowed) and `gateway/errors.ts` (how it says that an allowance is used up). `tests/security/free-only.test.ts` shows which rules it has to pass.
