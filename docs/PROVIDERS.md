# Free AI providers

Checked on **27 December 2026** against each provider's official pages. Offers change, so Mitra asks you to check again after 90 days. The list that the app really uses is `src/server/gateway/catalog.ts`.

Hosted providers could not be called from the machine Mitra was built on. Their rules come from the official documentation, and their requests and error answers are covered by automatic tests. Ollama was tested with a real model.

## At a glance

| Provider | Free allowance | Card needed | Why it cannot cost money |
|---|---|---|---|
| **Google Gemini** | Free requests per model and day. Google does not publish the number, so Mitra shows "unknown". | No | Without billing, Google refuses requests instead of charging. Any sign of a paid tier switches Gemini off in Mitra. |
| **Cloudflare Workers AI** | 10,000 Neurons in any 24 hours, roughly 200 assistant steps | No | On the Workers Free plan, requests fail when the allowance is used up. |
| **OpenRouter** | 50 requests a day, 20 a minute, for all free models together | No | Mitra only calls models that end in `:free` and sends a maximum price of zero, which OpenRouter enforces. |
| **Groq** | About 100 requests a day and 8,000 tokens a minute per model | No | The Free plan has no payment method and simply stops. |
| **Ollama** | No limit | No account at all | Runs on your own computer. Its paid cloud models are blocked. |
| **Claude, included Max credits** | The monthly API credit of your Max plan | Only your existing plan | See the conditions below. |

**Recommended:** Gemini first, then Cloudflare as a reserve. With both connected, Mitra switches by itself when one allowance is used up.

## How to connect each one

### Google Gemini

1. Open [aistudio.google.com/api-keys](https://aistudio.google.com/api-keys) with your personal Google account and create a key.
2. The Projects page must keep showing "Set up billing". Do not click it, and do not claim credits there.
3. If Google asks for verification, scan the code with your phone. It is free.

Good to know:
- Google may use free-tier content to improve its products, and people may review it. Mitra therefore does not send your saved memories to Gemini unless you allow it.
- The free tier is for adults and is not offered for apps in the EU, the UK and Switzerland.
- Daily limits reset at midnight Pacific time. Your own limits: [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit).

### Cloudflare Workers AI

1. Create a free account at [dash.cloudflare.com](https://dash.cloudflare.com) and stay on the Workers Free plan.
2. Open **AI → Workers AI → Use REST API** and create a token.
3. Paste the token and the account ID (32 letters and digits) into Mitra.

Do not buy AI Gateway credits, and keep automatic top-up off.

### OpenRouter

Create a key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) and never add credits. The free models change often. Mitra loads the current list and only keeps models whose price is zero. It also asks for providers that do not collect prompts.

### Groq

Create a key at [console.groq.com/keys](https://console.groq.com/keys). Very fast, but the small token limit is too tight for long documents. Groq's own pages do not agree on the exact limits, so Mitra uses the lower numbers. In the Groq settings you can turn on Zero Data Retention.

### Ollama (local)

Install it from [ollama.com/download](https://ollama.com/download) and run `ollama pull qwen3:4b`. This works only when Mitra runs on your own computer, because a website cannot reach your computer.

### Claude with the credit of a Max plan

1. In claude.ai, open **Settings → Billing → API credits** and claim the credit for your Console organisation.
2. Check that this organisation has **no** purchased credits, **no** saved payment method and auto-reload **off**. Then Anthropic refuses requests when the credit ends.
3. Create an API key in the Console and paste it into Mitra. Mitra never uses the login of your Claude subscription itself.

Mitra calls only Claude Haiku 5.5, the lowest-priced current model, keeps every request in its lower price range, and stops at the monthly limit you set.

## Not used, and why

| Provider | Reason |
|---|---|
| OpenAI API | No free text generation. A ChatGPT plan does not include API credit. |
| Cerebras | The free tier ended. A trial needs a payment method. |
| Mistral | Official pages disagree on whether the free mode still includes API use. |
| Hugging Face Inference | Free accounts no longer receive credits. |
| NVIDIA API Catalog | Trial only, and prompts are recorded to improve NVIDIA products. |
| Cohere trial keys | Not allowed for real use. |
| GitHub Models | Shut down in July 2026. |
| Ollama Cloud | Accounts are pay as you go. |
| Vercel AI Gateway | Its free credit needs a card. |

## What happens when a limit is reached

| Situation | What Mitra does |
|---|---|
| Too many requests in a minute | Waits as long as the provider asks, then tries again |
| Daily allowance used up | Switches this model off until the reset and uses another connected free model |
| All allowances used up | Saves the task and shows: "Free AI allowance exhausted. Please select another available model or try again after the reset." |
| The provider asks for payment | Switches the provider off. Only you can switch it on again. |

## Web search and other data

| Service | Used for | Cost |
|---|---|---|
| Tavily | Web search. Works without a key for a small number of searches. A free key gives 1,000 credits a month. | Free, no card |
| Wikipedia, Wikivoyage | Background facts, travel guides, and reserve when Tavily is used up | Free |
| OpenAlex | Research papers | Free |
| Open-Meteo | Weather (personal use) | Free |
| Frankfurter | Currency rates | Free |
| Nager.Date | Public holidays. Indian holidays are part of Mitra. | Free |
