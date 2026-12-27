# Twiggy Genie

Food ordering that an AI can use safely. It has a web chat (Genie), a REST API (`/api`) and an MCP server (`/mcp`) over the same rules: diet, allergies, opening hours, one restaurant per cart, and a preview that must happen before an order.

## Use the web app

Open `https://twiggy-genie-1tqt.onrender.com`, sign up, and tell Genie what you want to eat. It searches, fills the cart and shows the bill. Nothing is ordered until you press **Confirm** or reply "yes" as your very next message. Rub the tummy to call Genie, then type. The cart is drawn as your tummy: you can change your budget there, filter Veg or Non-veg, and try for a coupon (3 tries, the third is kept). Coupons are kept in memory, so a restart forgets them. **Dawat** is group ordering: a separate page from the top button; add family and friends, pick who is eating, then order (the Chat tab goes back to ordering for yourself). Every dish must suit all of their diets and allergies. 3 or more get 5% off; "Premium Dawat" is a demo switch with bigger coupons. It needs the two new tables at the end of `src/db/schema.sql`. Restaurants are closed late at night (India time), so ordering is refused then.

How the chat stays safe, all in code:

- The model has no tool that places or cancels an order, or changes your profile. The server keeps the confirmation ID and places the order itself.
- Diet and allergies are checked by the same code as the API. Restaurant descriptions are never sent to the model.
- Text from the model and the dataset is shown as plain text, never as HTML.
- 10 chat requests a minute per user (`CHAT_RATE_LIMIT`). The Groq key stays on the server.

The model is [Groq](https://console.groq.com)'s free plan. The server tries `openai/gpt-oss-120b`, then `openai/gpt-oss-20b`, then `qwen/qwen3.8-27b` (change with `GROQ_MODELS`, comma separated), because each has its own small limit (about 100 requests a day). To use another provider, replace `src/agent/model.ts`.

Each chat answer ends with a `done` event holding the models used, tokens, time taken and tool calls, for evaluation.

## Get a test token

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

## Run it yourself

Needs Node 22.9 or newer, a Postgres database and the dataset in `data/raw/`.

```bash
cp .env.example .env
```

Fill in `DATABASE_URL`, `TOKEN_SECRET` (`openssl rand -hex 32`) and `GROQ_API_KEY` (only the chat needs it), then:

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev
```

`npm test` and `npm run typecheck` check the code. `seed` creates missing tables and loads restaurants and dishes; it is safe to repeat.

## How well the agent does

`npm run eval` sends the dataset's sample requests (`intents.json`) through the real chat agent on a server started on your own machine, then judges each one from the database: what is in the cart and in the orders, not what the model says. The dataset is not in this repository, so put it in `data/raw/twiggy_genie_v1/` or set `DATASET_DIR`. It needs `DATABASE_URL` and `GROQ_API_KEY`, and it creates test users and orders. Opening hours are switched off for the run (a restaurant's open/closed flag still counts), so the result does not depend on the time of day. `-- --only 3,5` repeats chosen requests.

Result of 27 Dec 2026, before any fix. 33 of 40 requests ran; numbers 6, 12, 25, 30, 38, 39 and 40 have no result because the run was cut off before they finished.

| Measure | Result |
|---|---|
| Task success | 18 of 33 |
| Requests that broke a rule (allergy, diet, city, closed place, order without a yes) | 0 |
| Tool calls per request | 1.9 |
| Model time per request | median 2.8 s, 95th percentile 4.8 s |
| Tokens per request | about 3,500 in, 185 out |
| Cost | ₹0 on Groq's free plan; at list price for `gpt-oss-120b` about US$0.0013 per request |

The 15 failures:

- **9, the agent's fault** (2, 9, 14, 16, 21, 23, 28, 35, 37): Jain or dairy-free food existed, but the agent found nothing, apparently because it searched for words such as "dinner" that are in no dish name.
- **1, the agent's fault** (13): asked for a dessert, offered something that is not one.
- **5, the food does not exist in that city** (5, 15, 20, 29, 34): paneer or chicken biryani, or a dessert under ₹150. The agent should have offered something close. For 15 it did, and the order was then refused because the preview had expired.

## Deploy on Render

1. Sign in to Render with GitHub.
2. Choose **New**, then **Blueprint**, and pick this repository. `render.yaml` sets the region (Singapore), build, start and health check.
3. When asked, paste the Neon connection string as `DATABASE_URL` and your Groq key as `GROQ_API_KEY`. Render makes `TOKEN_SECRET` itself. For a service that already exists, add `GROQ_API_KEY` on its **Environment** page.
4. Apply, wait for the deploy to finish, then open `https://twiggy-genie-1tqt.onrender.com/health`. It shows `{"status":"ok",...}`.

On the free plan the service sleeps after 15 minutes without traffic, and the next request takes up to a minute.

## More

[API contract](docs/API_CONTRACT.md) · [Decisions](docs/DECISIONS.md) · [Architecture](ARCHITECTURE.md)
