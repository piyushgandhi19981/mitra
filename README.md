# Mitra मि

**Your own AI operator. You give it a job, it makes a plan, uses tools and hands you finished files.**

Mitra runs on free AI allowances only. It has no paid mode, no paid fallback and nowhere to enter a card.

![Mitra finishing a task](docs/images/task.png)

*The pictures show demo data. The AI answers in them were scripted for testing.*

## What it can do

| You ask for | Mitra delivers |
|---|---|
| "Research this topic and write a report" | A Word or PDF report with numbered sources |
| "Compare these two PDFs" | The differences, with page numbers |
| "Is sales file ka analysis karo" | An Excel file with formulas, totals and charts |
| "Make slides for my talk" | A PowerPoint file with speaker notes |
| "Plan 3 days in Jaipur" | An itinerary with weather and holidays |
| "Check this GitHub pull request" | A code review (reading only, Mitra never changes a repository) |
| "Remind me on Monday" | A task with a reminder, also for your calendar |

You can watch every step, pause a task, close the browser and continue later. Deleting something, or sending data to a server you connected, always needs your OK. English, हिन्दी and Hinglish all work.

![Mitra in Hindi with the dark design](docs/images/hindi-dark.png)

---

## Put it online for free

You need a [GitHub](https://github.com) account, a [Vercel](https://vercel.com) account (plan **Hobby**) and a Google account. No card. Use your **personal** email for all of them, not your work email.

### 1. Put this folder on GitHub

Use [GitHub Desktop](https://desktop.github.com). The website takes only 100 files at a time, and Mitra has more.

1. Unpack the ZIP. You get a folder called `Mitra`.
2. In GitHub Desktop, choose **File → Add local repository** and select the folder.
3. Click **create a repository**, then **Create repository**, then **Publish repository**.
4. Keep **Keep this code private** switched on, and choose your own name, not an organisation.

### 2. Turn off AI training at Vercel

Vercel may use projects on its free plan to train AI unless you say no. Open **Team Settings → Data Preferences** in Vercel and switch it off before you add the project.

### 3. Create the project

1. In Vercel, click **Add New → Project** and import your `mitra` repository. Leave the build settings as they are.
2. Open **Environment Variables** and add these two:

| Name | Value |
|---|---|
| `MITRA_SECRET` | At least 32 random characters. A password manager can make one, or run `npm run secret`. |
| `MITRA_SETUP_CODE` | A code only you know, at least 8 characters |

3. Keep both somewhere safe. If `MITRA_SECRET` changes later, you have to enter your AI keys again.
4. Click **Deploy**.

### 4. Add the free database

1. In your Vercel project, open **Storage**, choose **Neon** and create a database.
2. Pick the plan called **Free** and the region **Washington, D.C. (iad1)**. Leave the prefix field empty.
3. Connect it to your project. Vercel then adds `DATABASE_URL` by itself.
4. Open **Deployments**, click **⋯** next to the newest one and choose **Redeploy**. New settings only work after that.

If a page ever asks for a card, stop. You can also create a free database at [neon.com](https://neon.com) and paste its connection string as `DATABASE_URL`.

### 5. Create your account

Open the main address of your project, for example `https://mitra-yourname.vercel.app`. You find it under **Domains** on the project page. The longer addresses there are only for testing and ask for a Vercel sign-in.

Enter your name, email, a password and your setup code. You then get a recovery code. Save it, because it is the way back in if you forget your password.

### Share it with others

Send them the same main address. They click **Create account** and do not need a setup code. Everyone gets their own chats, files and memories, and connects their own free AI key.

- Never share your setup code or your own AI key.
- Everyone's data is in your database. Online, each person has 50 MB for files (you have 250 MB), and everyone together 600 MB.
- Anyone who knows the address can sign up. To stop new accounts, add `MITRA_ALLOW_SIGNUPS` with the value `false` in Vercel and redeploy. Existing accounts keep working.
- Everyone shares the free limits of your Vercel and Neon plans. If they are used up, Mitra pauses until they reset.

### 6. Connect a free AI

Open **Settings → Models** in Mitra. The easiest start is Google Gemini:

1. Open [aistudio.google.com/api-keys](https://aistudio.google.com/api-keys) and create a key. Check at the top right that you are signed in with your **personal** Google account.
2. Do **not** click "Set up billing" there. Without billing, Google cannot charge you.
3. Paste the key into Mitra.

Google may read what you send on its free tier, so do not use it for very private things. For those, connect Cloudflare as well, or run a model on your own computer. [All free options and their limits →](docs/PROVIDERS.md)

---

## Run it on your own computer

Install [Node.js](https://nodejs.org) 22 or newer. Then open a terminal in this folder:

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Open <http://localhost:3000>. No database or settings are needed. Your data stays in the folder `.data`.

**Without any account:** install [Ollama](https://ollama.com/download), then get a model. Mitra finds it by itself. It needs a computer with 16 GB of memory, and tasks take much longer than online.

```bash
ollama pull qwen3:4b
```

**On your phone, in your own Wi-Fi:** put `MITRA_SETUP_CODE=your-own-code` into a file called `.env`, then start Mitra like this. It prints the address to open.

```bash
npm run start:network
```

## The Android app

<img src="docs/images/phone-approval.png" alt="The Android app asks before it deletes a file" width="280">

Copy the file `mitra.apk` to your phone, tap it, and enter the address of your Mitra. [Step by step →](mobile/README.md) The file is not part of the GitHub folder because it is too large for that. The code of the app is in the folder `mobile` (React Native with Expo).

On an iPhone, open your Mitra in Safari and choose **Share → Add to Home Screen**. The website is made for phones too.

---

## How it stays at ₹0

- Only models from a [checked list](docs/PROVIDERS.md) can be called. A guard looks at every single request just before it is sent and stops anything else.
- When a free allowance is used up, Mitra stops and tells you. It never switches to a paid model.
- If a provider ever asks for money, Mitra switches that provider off until you look at it.
- If a provider does not say how much is left, Mitra shows "unknown" instead of a guess.

Free offers change. The list was checked on 27 December 2026, and Mitra reminds you when it gets old. Three things are in your hands: do not add a card to Vercel, Neon or Google AI Studio, do not start a "Pro trial", and keep this for personal use, because Vercel's free plan is not for business.

**Claude Max:** if you claimed the API credit that comes with your plan, Mitra can use it, up to a monthly limit you set. This links Mitra to your Claude account, so skip it if that account uses your work email. **ChatGPT Plus** has no API credit, so Mitra does not use it.

## Good to know

- Reminders appear while Mitra is open. The Tasks page can also export them to your calendar.
- Scanned PDFs without text can only be read as pictures. Upload the page as an image and use a model that can see, such as Gemini.
- One file can be up to 20 MB, all your files together up to 250 MB (50 MB for people you invite).
- Online, a very long task pauses when no Mitra page is open. It continues at the same place when you open it again.
- PDF files support Hindi and most European languages. For other scripts, choose Word.

## If something goes wrong

| You see | Do this |
|---|---|
| "Almost ready" | Something from step 3 or 4 is missing. The page shows what. Redeploy afterwards. |
| "Free AI allowance exhausted" | Choose another model or wait for the reset. The Usage page shows the time. |
| "The provider did not accept this key" | Copy the key again. New Google keys need about a minute. |
| Forgot your password | On the sign-in page, choose "Forgot password?" and enter your recovery code. The owner can also use the setup code. |

## For developers

| Command | What it does |
|---|---|
| `npm run dev` | Starts Mitra for development |
| `npm test` | Unit, security and task tests |
| `npm run test:e2e` | Browser tests (after `npm run build`; the first time also `npx playwright install chromium`) |
| `npm run test:clicks` | Clicks every button on every page, on computer and phone (takes a few minutes) |
| `npm run lint`, `npm run typecheck` | Code checks |

[Architecture](docs/ARCHITECTURE.md) · [Threat model](docs/THREAT_MODEL.md) · [Free AI providers](docs/PROVIDERS.md) · [Decisions](docs/DECISIONS.md)

## Licences

Mitra is under the [MIT licence](LICENSE). The PDF fonts (Noto) are under the [SIL Open Font License](assets/fonts/OFL.txt). Weather comes from [Open-Meteo](https://open-meteo.com) (CC BY 4.0), and encyclopedia and travel texts from Wikipedia and Wikivoyage (CC BY-SA 4.0).
