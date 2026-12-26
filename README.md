# Twiggy Genie

A food ordering backend that an AI can use safely. It has a REST API (`/api`) and an MCP server (`/mcp`) over the same rules: diet, allergies, opening hours, one restaurant per cart, and a preview that must happen before an order.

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

Fill in `DATABASE_URL` and `TOKEN_SECRET` (`openssl rand -hex 32`), then:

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

## Deploy on Render

1. Sign in to Render with GitHub.
2. Choose **New**, then **Blueprint**, and pick this repository. `render.yaml` sets the region (Singapore), build, start and health check.
3. When asked for `DATABASE_URL`, paste the Neon connection string. Render makes `TOKEN_SECRET` itself.
4. Apply, wait for the deploy to finish, then open `https://twiggy-genie-1tqt.onrender.com/health`. It shows `{"status":"ok",...}`.

On the free plan the service sleeps after 15 minutes without traffic, and the next request takes up to a minute.

## More

[API contract](docs/API_CONTRACT.md) · [Decisions](docs/DECISIONS.md)
