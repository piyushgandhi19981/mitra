# Decisions

Why Mitra is built the way it is. Checked in December 2026.

| Question | Decision | Why | Not chosen |
|---|---|---|---|
| Framework | Next.js with TypeScript | Website and server in one project, runs on Vercel's free plan without configuration | NestJS: a second server that would need its own hosting |
| Database | PostgreSQL: Neon online, PGlite locally | The same database everywhere, free, and nothing to install on your computer | SQLite: files do not survive on Vercel. Local storage: not safe or shared between devices |
| Long tasks | Own engine with checkpoints in PostgreSQL | Survives crashes and the 300-second limit, no extra service | Temporal, Inngest, Trigger.dev: one more account, limits or a server |
| AI access | Vercel AI SDK as a library, behind an own guard | Well-kept connections to all providers. The guard keeps control over every request. | Vercel AI Gateway: needs a card. Agent frameworks: hide the steps we want to show and secure |
| Sign-in | Email and password, own sessions | No outside service, works offline | Hosted sign-in services: another account and more data elsewhere |
| Password reset | Setup code | Free email services need a domain or a card | Reset by email |
| Files | In PostgreSQL, in parts | One service less, and files are deleted together with the account | Object storage: needs another account, often a card |
| Creating files | `docx`, `pptxgenjs`, `pdfkit` and an own Excel writer | Run anywhere without Office. Excel files contain real formulas. | Headless browser for PDF: too large for the free plan |
| Code from the AI | QuickJS in WebAssembly | Fully separated from Mitra | Node's `vm`: is not a security boundary |
| Web search | Tavily, then Wikipedia | Free without a card, made for this use | Google and Bing search: paid or shut down |
| Phone | Expo app that uses the same API | One small code base, and an APK without a store | A page in a frame: feels wrong and is harder to secure |
| Background work | Only while a page is open | Free hosting has no permanent process. State is always saved. | A paid worker |

## Deliberately left out

- **Sending email, buying, changing repositories.** Mitra prepares drafts, you act.
- **Push notifications.** They need further services. Reminders can be exported to your calendar instead.
- **Text recognition for scanned PDFs.** Too heavy for free hosting. Models that can see read single images.
