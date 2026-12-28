# Threat model

What could go wrong, what Mitra does about it, and what remains. Tests are in `tests/security` and `tests/integration`.

## What we protect

1. Your money: no request may cost anything.
2. Your data: chats, files, memories, tasks.
3. Your keys: AI providers, GitHub, connected servers.
4. Your accounts and files: nothing is deleted, sent or changed without your OK.

## Who we do not trust

- Everyone on the internet who finds the address of your Mitra.
- Text in web pages, files, repositories and answers of connected servers. It can contain hidden orders for the AI.
- The AI itself. It can be wrong or fall for such orders. So it never decides about permissions; code does.
- Other people with an account on the same Mitra.

## Threats and protection

| Threat | Protection | Test |
|---|---|---|
| **An AI request costs money** | Fixed list of free models. A guard checks address, model, tools and options of every request right before it is sent. Any request for payment switches the provider off. | `free-only`, `quota`, `provider-errors` |
| **A web page or file gives the AI orders** (prompt injection) | Foreign text is marked as data with a random marker, and hidden characters are removed. More important: deleting always asks you, and so does opening an address the AI made up. Even a completely fooled AI cannot do either alone. | `untrusted-content`, `tasks` |
| **Private data leaves through a web address or picture** | Only addresses from you, a search or an opened page are opened without asking. Pictures from other sites never load. | `untrusted-content`, `task.spec` |
| **Mitra is used to reach internal servers** (SSRF) | Private and local addresses are blocked, also after redirects and at the moment the name is looked up. Only standard ports. | `addresses` |
| **Someone else claims your Mitra or opens an account** | The owner account needs the setup code. Others get separate accounts, and the owner can close sign-up. A forgotten password needs a personal recovery code that works once. Passwords are stored with scrypt. Guessing is stopped after 8 tries in 15 minutes. | `auth` |
| **A stolen or forgotten session** | Random tokens, only their hash is stored. Cookies are HttpOnly, SameSite and `__Host-`. Sessions end by themselves; a new password ends all others. | `auth` |
| **Another website acts in your name** (CSRF) | Every change must come from Mitra's own pages (Origin and Sec-Fetch-Site). | `requests` |
| **Scripts in an answer or file run in your browser** (XSS) | React escapes everything, HTML in answers is ignored, and a strict Content Security Policy only allows scripts with a one-time code. | `task.spec`, `pages.spec` |
| **Attacks on the database** (SQL injection) | All queries use parameters. | `requests` |
| **One user reads the data of another** | Every query includes the user. A wrong owner looks like "not found". | `isolation` |
| **One person uses up everything** | Limits for sign-ups, requests and storage: 50 MB per invited person and 600 MB in total online. | `auth`, `uploads` |
| **Keys leak** | Stored with AES-256-GCM and tied to user and provider. Never sent to the browser. Removed from logs, exports and text for the AI. | `secrets` |
| **Dangerous files** | The content decides, not the name. Programs, macros, archives and compression bombs are refused. Files are only read as text and only sent back as downloads. | `uploads` |
| **Code written by the AI does damage** | Runs in QuickJS inside WebAssembly, without network, files or access to Mitra, with limits for time and memory. | `sandbox` |
| **An approval is misused** | It is tied to the exact action, counts once and runs out after 24 hours. | `tasks` |
| **A connected MCP server is hostile** | Every tool needs approval until you trust it. If the server changes a tool, the trust is gone. Answers count as foreign text. | `untrusted-content` |
| **Repositories are changed** | There is no writing function for GitHub, and the client only sends GET requests. | `untrusted-content` |
| **Memory stores sensitive things silently** | The AI can only suggest; you accept. Passwords, card and ID numbers are refused, health, money and similar topics are not even suggested. | `memory` |

There is also an activity log in **Settings → Security**. It shows sign-ins, saved keys, approvals and deletions, without their content.

## What remains

- **Sign-up is open.** Anyone who knows the address can create an account and use part of the free hosting limits. Set `MITRA_ALLOW_SIGNUPS=false` to stop that. The person who runs Mitra has access to its database.
- **The AI can still be wrong or misled in its answers.** Protection limits what it can *do*, not what it says. Check important facts through the sources.
- **The malware check is basic.** It blocks programs, macros and known tricks, but it is not a virus scanner. Mitra never opens files as programs. Do that only with files you trust.
- **Free AI providers see what you send them.** Google may learn from it. Use a local model for very private things.
- **The owner of the hosting can read the database.** Keys are encrypted, chats and files are not. Whoever has your Vercel or Neon account has your data, so use two-factor sign-in there.
- **`style-src` allows inline styles**, because interface libraries need them. Inline scripts stay blocked.
- **In your own Wi-Fi, the connection is not encrypted.** Online it always is.
- **No independent security audit has been done.**

## If something happens

1. Open **Settings → Security** and sign out all devices. Change your password.
2. Delete the affected keys at the provider and create new ones.
3. If `MITRA_SECRET` may be known to others, replace it in Vercel and redeploy. Saved keys then have to be entered again.
