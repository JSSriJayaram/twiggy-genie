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

## Cart (done)
- `src/commerce/cart.ts`: `viewCart`, `addItem`, `setQuantity`, `removeItem`, `clearCart`. The MCP tools can call these; they throw `CartError` with a code.
- Routes: `GET` and `DELETE /api/cart`, `POST /api/cart/items`, `PUT` and `DELETE /api/cart/items/:dish_id`.
- Refuses allergens, diet, another city, closed restaurants and a second restaurant. At most 100 of one dish.
- `items[].blocked_reason` is set if a profile change made a dish in the cart unsafe. Preview must refuse such a cart.
- `addExtraAllergens` (`POST /api/cart/allergens`) sets the one-order extra allergy. It only adds.

## Orders
- `src/commerce/orders.ts`: `previewOrder`, `placeOrder`, `getOrder`, `cancelOrder`. The MCP tools can call these; they throw `CartError` with a code.
- Routes: `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`.
- Above the threshold or over the user's budget, the first try is always refused and saved in `confirmations.second_approval`. A later try needs `second_confirmation: true`. This still does not prove a human approved.
- Status is brought up to date when an order is read or cancelled. `SIM_SECONDS_PER_MINUTE` speeds it up for demos.
- Tests: `tests/orders.test.ts`.

## Not done
Interrupted test runs may have left `eval-...@eval.invalid` test users in the database.

## Rules the code must follow (the database does not enforce these)
- Hide and refuse dishes with the user's allergens, plus `carts.extra_allergens`, and dishes that break the diet.
- Closed = `is_open` is false, or India time is outside `opens_at`-`closes_at` (may cross midnight). `CHECK_OPENING_HOURS=false` skips the clock check.
- Never return `restaurants.description`.
- City rule: a user can only order from a restaurant in their own city (`CITY_MISMATCH`).
- One restaurant per cart. Every cart change raises `carts.version`.
- On place order: check the confirmation (owner, expiry, unused, cart version), then allergens, diet, closed status and price again.
- Above `HIGH_VALUE_THRESHOLD`, refuse the first `place_order`, then require `second_confirmation`.
- Read and write carts, confirmations and orders by the token's `user_id` only.

## Watch out
- `schema.sql` does not change existing tables. For a new column, run `alter table` too.
- Dish names repeat inside a restaurant: order by `id`.
- Spice level is 0 to 5. There is no `fish` allergen in the data.
