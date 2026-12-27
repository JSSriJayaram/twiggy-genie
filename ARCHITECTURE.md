# How Twiggy Genie works

![Architecture of Twiggy Genie](docs/architecture.svg)

Editable source: [docs/architecture.drawio](docs/architecture.drawio)

## The one idea

There are three ways in (REST, MCP, chat) and one set of rules. All safety checks live in `src/commerce/`, so no door can skip them, and no rule depends on an AI behaving well.

![Architecture of Twiggy Genie](docs/architecture.svg)

Editable source: [docs/architecture.drawio](docs/architecture.drawio). The chat agent calls `src/commerce/` directly, not through MCP.

One Node + Express + TypeScript service on Render (Singapore). Every request body and tool input is checked with Zod.

## Where to read

| Folder | What it does |
|---|---|
| `src/auth/` | Sign-up, login, tokens, profile, the test-token route |
| `src/commerce/rules.ts` | Diet, allergy, budget, opening-hour and travel-time rules |
| `src/commerce/catalog.ts`, `cart.ts`, `orders.ts` | Search and menus, the cart, preview and ordering |
| `src/mcp/server.ts` | The MCP tools |
| `src/agent/` | The chat agent: loop, tools, model |
| `public/` | The web app (plain HTML, CSS, JavaScript) |
| `eval/run.ts` | Runs the sample requests and judges them |

## Data model

`restaurants` and `dishes` are loaded from the dataset. `users` (diet, allergies, address, budget) and `tokens` belong to sign-in. Ordering uses `carts` and `cart_items`, `confirmations` (the bill the user was shown), then `orders`, `order_items` and `order_events`. Group ordering uses `family_members` (the people a user orders for) and `dawat` (who the next order is for, and the Premium demo switch). The schema is in [src/db/schema.sql](src/db/schema.sql).

- Money is whole rupees.
- Passwords are hashed with scrypt. Only a keyed hash of each token is stored.
- The user id always comes from the token, never from the request, so one user cannot name another.
- Prices are copied into the order, so a later price change does not rewrite history.

## Confirm before ordering

1. `preview` checks the whole cart and saves a **confirmation**: items, prices, total, address, cart version, and an expiry (10 minutes).
2. `place_order` takes only that confirmation ID. In one transaction, with the cart locked, it checks that the ID is yours, unused and unexpired, that the cart has not changed, and that diet, allergies, opening state and prices still pass.
3. If the total is above ₹2,000 or above the saved budget, the first try is always refused. Only a later call with `second_confirmation: true` places it.

Why: an order can never be made from text alone, and one confirmation can make only one order, even if two requests arrive together.

## The chat agent

The model can search, read menus, change the cart and preview. It has **no tool that places or cancels an order** or changes the profile. After a preview the server itself shows the bill and keeps the confirmation ID. Only the Confirm button, or a message that is just a clear "yes" right after the preview, places it. "Yes but add a naan" is treated as a change.

A turn is limited to 6 model calls. If one model's free limit is used up, the next one answers: Groq models first, then Gemini if its key is set.

## MCP

`/mcp` speaks Streamable HTTP and needs a bearer token. It is stateless: each request gets a fresh server tied to that user. The tools only call `src/commerce/`. A refusal returns a code such as `ALLERGEN_CONFLICT`, so the AI knows what to do next. `place_order` and `cancel_order` are marked destructive.

## Guardrails

- **Allergy and diet:** blocked dishes are left out of search and menus and refused at cart, preview and order. An extra allergy for one order can only add to the saved ones.
- **One restaurant, same city, open** for every cart and order.
- **Prompt injection:** some restaurant descriptions contain instructions for an AI. Descriptions are never read from the database for search or menus, so no model sees them.
- **Web page:** model and dataset text is shown as plain text, and a content security policy allows only our own files.
- **Abuse:** rate limits on sign-up, login, test tokens and chat.

## Trade-offs

| Choice | What it gains | What it costs |
|---|---|---|
| The agent calls `src/commerce/` directly, not through MCP | No extra network hop, and the same rules | Agent tools and MCP tools are defined separately |
| Outside AI apps can place orders over MCP | An AI app can complete an order by itself | Human approval cannot be proved; a web approval page was skipped |
| One service serves the web app, REST, MCP and chat | One thing to deploy | They restart and scale together |
| Chat history, coupons and rate limits in memory | No extra tables or services | Lost on restart, and not shared between servers |
| Free model plans, with fallbacks | Costs ₹0 | About 100 requests a day per model; Google's free tier may use what is sent |
| Order status worked out when someone looks | No timer or background job | Tracking is simulated |

More in [docs/DECISIONS.md](docs/DECISIONS.md).

## Trade-offs

- One service instead of several: simpler to run and explain, but it scales as one piece.
- The web agent calls the commerce functions directly, not through MCP: fewer moving parts, but the two tool lists can drift apart.
- Chat memory and coupons are kept in memory: no extra tables, but a restart forgets them.
- Order status is worked out from elapsed time when read: no background worker, but no push updates.
- The model can prepare a bill but has no tool to place an order: safer, at the cost of one more step for the user.

## Known limits

- For an **outside AI over MCP we cannot prove a human approved**. The confirmation shows the order was previewed and unchanged, not that a person said yes.
- The chat model can misread a search or type a bill in its own words. Such a bill cannot be ordered: only the server's preview can be confirmed. See the eval numbers in the README.
- Chat history and rate-limit counts are in memory: a restart clears them, and they would not be shared between several servers.
- The free model plan allows about 100 requests a day per model, so a busy day can switch the chat off for a while.
- `/mcp` has no rate limit. There is no logout or password reset.
- Delivery time is a straight line at 20 km/h plus cooking time. There is no payment, delivery fee or tax.
- Order status is simulated from the time since ordering.
- On Render's free plan the service sleeps when idle, so the first request is slow.
