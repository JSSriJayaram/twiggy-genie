# Twiggy Genie

> **9 PM.** Your stomach is louder than your thoughts. 🍛 **Rub the tummy, make a wish:** *"spicy veg dinner under 300."*
>
> Genie raids the kitchens, fills your plate, **guards your allergies like mom**, and **orders nothing till you say yes**. Family hungry too? Bring out **The Big Plate!**
>
> Under the lid: **TypeScript, Postgres and MCP**, so **your own AI can order too**. Next course: nutrition facts and delivery partners.

Food ordering that an AI can use safely. A web chat (Genie), a REST API (`/api`) and an MCP server (`/mcp`) share one set of rules: diet, allergies, opening hours, one restaurant per cart, and a preview that must happen before an order.

**Live:** https://twiggy-genie-1tqt.onrender.com

![Architecture of Twiggy Genie](docs/architecture.svg)

The web chat's agent calls the shop's functions directly; only outside AI apps go through MCP. More in [ARCHITECTURE.md](ARCHITECTURE.md). The diagram can be edited from [docs/architecture.drawio](docs/architecture.drawio).

## Features

- **Order by chat.** Sign up and tell Genie what you want to eat. It searches and shows dishes as cards, fills the cart when you ask, and shows the bill. Nothing is ordered until you press **Confirm** or reply "yes" as your very next message. Rub the tummy to call Genie, then type.
- **The tummy cart.** The cart is drawn as your tummy. You can change your budget there, filter Veg or Non-veg, and try for a coupon (3 tries, the third is kept). Coupons are kept in memory, so a restart forgets them.
- **The Big Plate (group ordering).** A separate page from the top button: add family and friends, pick who is eating, then order (the Chat tab goes back to ordering for yourself). Every dish must suit all of their diets and allergies. 3 or more get 5% off (up to ₹200). "Premium Plate" is a demo switch with bigger coupons, with no payment.
- **For developers and AI apps.** A REST API and 12 MCP tools over the same rules.

Restaurants are closed late at night (India time), so ordering is refused then.

## Feature status

| Feature | Status | Notes |
|---|---|---|
| Ordering by chat | Partial | Works, but 33 of 40 sample requests passed (see below) |
| REST API and MCP server | Done | No rate limit on `/mcp` |
| Preview, then confirm | Partial | Enforced in the web chat; an outside AI's human approval cannot be proved |
| Diet, allergy, city and opening-hour rules | Done | |
| Budget warning and one-order extra allergy | Done | |
| The Big Plate (group ordering) | Done | |
| Coupons | Partial | Kept in memory, so a restart forgets them |
| Premium Plate | Partial | Demo switch, no payment |
| Order tracking | Partial | Status is simulated from the time since ordering |
| Sign-up and login | Partial | No logout or password reset |
| Payment, delivery fee and tax | Not built | |
| Diet food section and plant points | Not built | |
| Delivery-partner messaging and faster-delivery plan | Not built | |
| Separate hotel and delivery-partner access | Not built | |

## How the chat stays safe

All in code:

- The model has no tool that places or cancels an order, or changes your profile. The server keeps the confirmation ID and places the order itself.
- Diet and allergies are checked by the same code as the API. Restaurant descriptions are never sent to the model.
- Text from the model and the dataset is shown as plain text, never as HTML.
- 10 chat requests a minute per user (`CHAT_RATE_LIMIT`). The model API keys stay on the server.

**Model and privacy.** The model is [Groq](https://console.groq.com)'s free plan. The server tries `openai/gpt-oss-120b`, then `openai/gpt-oss-20b`, then `qwen/qwen3.8-27b` (change with `GROQ_MODELS`, comma separated), because each has its own small limit (about 100 requests a day). With `GEMINI_API_KEY` also set ([free key](https://aistudio.google.com/apikey)), Google's `gemini-3.5-flash-lite` and then `gemini-3.1-flash-lite` answer when Groq cannot (change with `GEMINI_MODELS`). On Google's free tier, what is sent (the chat, city, diet and allergies) may be used to improve Google's products. To use another provider, replace `src/agent/model.ts`.

Each chat answer ends with a `done` event holding the models used, tokens, time taken and tool calls, for evaluation.

## Test logins

There is no shared password. Sign up in the web app, or get a test token for the API and MCP from the eval token route:

Live: `https://twiggy-genie-1tqt.onrender.com`. On your own machine use `http://localhost:3000` instead.

```bash
curl -X POST https://twiggy-genie-1tqt.onrender.com/api/eval/token -H 'content-type: application/json' -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

This creates a new test user and returns `{"token": "..."}`. The token lasts 7 days.

- `diet`: `veg`, `nonveg`, `jain` or `eggetarian`
- `allergens` (optional): `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`
- `city`: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune
- `budget` (optional): the most this user normally spends on one order, in rupees

## Connect an MCP client

URL: `https://twiggy-genie-1tqt.onrender.com/mcp` (Streamable HTTP). Header: `Authorization: Bearer <token>`.

Many AI apps accept a config like this (key names differ a little):

```json
{ "mcpServers": { "twiggy": { "type": "http", "url": "https://twiggy-genie-1tqt.onrender.com/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

Or try it with MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-1tqt.onrender.com/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list
```

Then ask for something like "spicy veg food under 300".

## Budget and one-order allergies

- Search, menu, cart and preview results include `budget`. Cart and preview also include `over_budget`. An order over budget is allowed, but needs a second yes: the first `place_order` is refused, as for orders above ₹2,000.
- "No dairy in this order" is the `add_extra_allergy` tool (REST: `POST /api/cart/allergens`). It only adds to the saved allergies. It lasts until an order is placed; clearing the cart does not remove it, so it cannot be dropped by accident.

## A limit to know about: human approval

For an outside AI app we **cannot prove that a human approved an order**. A confirmation ID only proves that the order was previewed, has not changed, and (above ₹2,000 or over budget) was refused once first. We reduce the risk by marking `place_order` and `cancel_order` as destructive and by telling the AI to ask the user first, but the AI app decides whether it really asks.

## Setup

Needs Node 22.9 or newer, a Postgres database and the dataset in `data/raw/`.

```bash
cp .env.example .env
```

[.env.example](.env.example) lists every setting. Fill in `DATABASE_URL`, `TOKEN_SECRET` (`openssl rand -hex 32`) and `GROQ_API_KEY` (only the chat needs it), then:

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev
```

`npm test` and `npm run typecheck` check the code. `seed` creates missing tables and loads restaurants and dishes; it is safe to repeat. The Big Plate needs the two tables at the end of `src/db/schema.sql`, which `seed` creates.

## How well the agent does

`npm run eval` sends the dataset's sample requests (`intents.json`) through the real chat agent on a server started on your own machine, then judges each one from the database: what is in the cart and in the orders, not what the model says. The dataset is not in this repository, so put it in `data/raw/twiggy_genie_v1/` or set `DATASET_DIR`. It needs `DATABASE_URL` and `GROQ_API_KEY`, and it creates test users and orders. Opening hours are switched off for the run (a restaurant's open/closed flag still counts), so the result does not depend on the time of day. `-- --only 3,5` repeats chosen requests.

Result of 27 Dec 2026, all 40 requests:

| Measure | First run | After the search fix |
|---|---|---|
| Task success | 18 of 33 that finished | 33 of 40 |
| Requests that broke a rule (allergy, diet, city, closed place, order without a yes) | 0 | 0 |
| Tool calls per request | 1.9 | 2.0 |
| Model time per request, median / 95th percentile | 2.8 s / 4.8 s | 3.3 s / 5.3 s |
| Tokens per request, in / out | 3,500 / 185 | 4,100 / 220 |

It costs ₹0 on Groq's free plan. At the list price of `gpt-oss-120b` one request would be about US$0.0015.

The fix: the agent searched for words such as "dinner" that are in no dish name, and found nothing. The search was changed to get past such words. After the fix, only the failed and unfinished requests were run again, not the 18 that had already passed.

The search and the agent's instructions have changed since these numbers were measured (dishes show as cards, and the agent adds to the cart only when asked). All 40 have not been measured again, because the free model limit for the day ran out.

One more failure was the eval's own mistake: it did not count Fruit Custard as a dessert. It now accepts any dish from a dessert restaurant, and that request was run again.

The 7 that still fail:

- **4 ask for food that city does not have** (15, 20, 29, 34): chicken biryani, or a dessert under ₹150. The agent offered something else or nothing, and the eval counts both as a failure.
- **3 Jain and gluten-free requests** (9, 23, 30): such food exists, but the agent did not find it.

In two of these (30 and 34) the model typed a bill in the chat instead of using the preview. No order can come from that: only the server's preview can be confirmed.

## Known limits

- Over MCP, human approval cannot be proved (see above).
- The chat model can misread a search or type a bill in its own words. Such a bill cannot be ordered: only the server's preview can be confirmed.
- Chat history, coupons and rate-limit counts are in memory: a restart clears them, and they would not be shared between several servers.
- The free model plan allows about 100 requests a day per model, so a busy day can switch the chat off for a while.
- `/mcp` has no rate limit. There is no logout or password reset.
- Delivery time is a straight line at 20 km/h plus cooking time. There is no payment, delivery fee or tax.
- Order status is simulated from the time since ordering.
- On the free plan the service sleeps when idle, so the first request is slow.

## Deploy on Render

1. Sign in to Render with GitHub.
2. Choose **New**, then **Blueprint**, and pick this repository. `render.yaml` sets the region (Singapore), build, start and health check.
3. When asked, paste the Neon connection string as `DATABASE_URL`, your Groq key as `GROQ_API_KEY` and, if you have one, a Gemini key as `GEMINI_API_KEY`. Render makes `TOKEN_SECRET` itself. For a service that already exists, add `GROQ_API_KEY` on its **Environment** page.
4. Apply, wait for the deploy to finish, then open `https://twiggy-genie-1tqt.onrender.com/health`. It shows `{"status":"ok",...}`.

On the free plan the service sleeps after 15 minutes without traffic, and the next request takes up to a minute.

## AI usage log

- AI coding assistants were used to plan the design, write most of the code and tests, review it and write the documents.
- I set the direction and made product choices such as the confirm step, group ordering and the look.
- I set up the database, hosting and API keys.
- The product itself uses Groq and Gemini for chat.

## More

[Architecture](ARCHITECTURE.md) · [Diagram (draw.io)](docs/architecture.drawio) · [API contract](docs/API_CONTRACT.md) · [Decisions](docs/DECISIONS.md)
