# Handover: MCP server (25 Dec)

## What MCP is
MCP (Model Context Protocol) is a standard way for an AI app to use outside tools. Our server lists its tools. Each tool has a name, a description, the input it accepts and the output it returns. The AI reads that list and calls the tools, so a judge's own AI can order food without us writing anything for it.

## What is built
One endpoint, `/mcp`, inside the same Express app as the REST API. It speaks "Streamable HTTP": the client sends a JSON message with `POST` and gets the answer back.

| Tool | What it does | Changes data? |
|---|---|---|
| `search_restaurants` | Restaurants and matching dishes in the user's city | no |
| `get_menu` | One restaurant's dishes the user can eat | no |
| `view_cart` | Cart and total | no |
| `add_extra_allergy` | Extra allergies for this one order, add-only | yes |
| `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart` | Edit the cart | yes |
| `preview_order` | The bill and a `confirmation_id` | saves the bill, orders nothing |
| `place_order` | Places the previewed order | yes, marked destructive |
| `track_order` | Status and history | no |
| `cancel_order` | Cancels before delivery starts | yes, marked destructive |

## Files, in the order to read them
- `src/mcp/server.ts`: everything about MCP. Output schemas, then `run` (errors), then `buildServer` (the tools), then `mcpRoute`.
- `src/app.ts`: one new line, `app.all("/mcp", requireAuth, mcpRoute())`.
- `src/commerce/catalog.ts`: search has new filters and returns dishes.
- `tests/mcp.test.ts`: 6 tests with a real MCP client.

## How one request works
1. `requireAuth` (the same check the REST API uses) reads `Authorization: Bearer <token>`. A bad token gets HTTP 401 and nothing else runs.
2. A new MCP server object is made for this request, tied to that user id.
3. The SDK checks the input against the tool's schema.
4. The tool calls a function in `src/commerce/`.
5. The answer goes back as text and as structured data that matches the output schema.

## Why it works this way
- **No rules in the MCP file.** Allergens, diet, city, opening hours, confirmation and the high-value check are all in `src/commerce/`. The REST API and MCP cannot disagree.
- **No tool accepts a user id.** The id comes from the token only, so an AI cannot be tricked into reading someone else's cart or order.
- **No sessions.** Nothing is kept between requests, so one user cannot reuse another user's connection, and a server restart loses nothing.
- **SDK version 2** (`@modelcontextprotocol/server`). It is the current stable release, and it also serves apps that use the older protocol. Both are tested.
- **Errors carry a code**, for example `{"error":{"code":"ALLERGEN_CONFLICT","message":"..."}}`, so the AI knows what to do next. Unexpected errors show only `INTERNAL_ERROR`; the details stay in the server log. One exception: input that does not match the schema is reported by the SDK itself as plain text starting with `Input validation error`.
- **Search returns dishes.** A request like "spicy, under 300, in 30 minutes" would otherwise need one `get_menu` call for every restaurant in the city. So `search_restaurants` also takes `max_price`, `min_spice_level` and `max_spice_level`, and lists up to 5 matching dishes per restaurant, best rated first.
- **Restaurant descriptions are never read** from the database by search or menu, so their hidden instructions cannot reach the AI.

## Get a test token
Set `ENABLE_EVAL_ROUTES=true` in `.env`, run `npm run dev`, then:

```bash
curl -X POST http://localhost:3000/api/eval/token -H 'content-type: application/json' -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru"}'
```

The token lasts 7 days. A normal sign-up or login token works too.

## Connect a client
Give the client the URL `http://localhost:3000/mcp` and the header `Authorization: Bearer <token>`.

MCP Inspector in the browser (choose "Streamable HTTP", enter the URL and the header):

```bash
npx @modelcontextprotocol/inspector
```

MCP Inspector in the terminal:

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list
```

Many AI apps read a config like this (the key names differ a little between apps):

```json
{ "mcpServers": { "twiggy": { "type": "http", "url": "http://localhost:3000/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

## Limits
- **Approval cannot be proved.** The tool descriptions and `preview_order` tell the AI to ask the user, and `place_order` is marked destructive, but an AI could still call it without asking. The server only proves that the order was previewed, is unchanged and, above the high-value limit, was refused once first.
- **Token in a header only.** There is no OAuth sign-in, so an app that only supports OAuth cannot connect.
- The server cannot send messages to the client on its own (`GET /mcp` is not used).
- `/mcp` has no rate limit.
- The saved budget is shown to the AI (`budget`, `over_budget`) and an over-budget order needs a second yes; the server does not block it outright.
- An extra allergy cannot be removed before an order is placed. This is on purpose, so it cannot be dropped by accident.
