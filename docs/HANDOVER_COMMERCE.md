# Handover: commerce data layer (24 Dec)

## Done
- Tables and indexes: `src/db/schema.sql`
- Seed script: `src/db/seed.ts`. Loaded on Neon: 120 restaurants, 3000 dishes.
- Tests: `tests/seed.test.ts` (3 pass, typecheck passes)

## Run it
1. Put `DATABASE_URL` in `.env` (never commit or print it). The dataset goes in `data/raw/`, which git ignores.
2. `npm install`, then `npm run seed` (safe to repeat), then `npm test`.

## Search and menus (done)
- `src/commerce/rules.ts`: diet, allergen, opening-hour and travel-time rules. Cart and orders must reuse these.
- `src/commerce/catalog.ts`: `searchRestaurants(userId, filters)` and `getMenu(userId, restaurantId)`. The MCP tools can call these directly.
- Routes: `GET /api/restaurants`, `GET /api/restaurants/:id/menu`.
- The menu also returns `hidden` (id, name, reason). For `get_menu` over MCP send only `hidden_count`.
- A restaurant's ETA in search is its quickest dish the user can eat, plus travel at 20 km/h.

## Not built yet
Carts, preview and place order, order status simulator, refusing orders from closed restaurants.

## Open question for the tech lead
Should the cart refuse a restaurant in another city? The contract does not say. The menu route shows it, with a very long ETA.

## Rules the code must follow (the database does not enforce these)
- Hide and refuse dishes with the user's allergens, plus `carts.extra_allergens`, and dishes that break the diet.
- Closed = `is_open` is false, or India time is outside `opens_at`-`closes_at` (may cross midnight). `CHECK_OPENING_HOURS=false` skips the clock check.
- Never return `restaurants.description`.
- One restaurant per cart. Every cart change raises `carts.version`.
- On place order: check the confirmation (owner, expiry, unused, cart version), then allergens, diet, closed status and price again.
- Above `HIGH_VALUE_THRESHOLD`, require `second_approval`.
- Read and write carts, confirmations and orders by the token's `user_id` only.

## Watch out
- `schema.sql` does not change existing tables. For a new column, run `alter table` too.
- Dish names repeat inside a restaurant: order by `id`.
- Spice level is 0 to 5. There is no `fish` allergen in the data.
