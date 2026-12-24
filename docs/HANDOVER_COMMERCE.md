# Handover: commerce data layer (24 Dec)

## Done
- Tables and indexes: `src/db/schema.sql`
- Seed script: `src/db/seed.ts`. Loaded on Neon: 120 restaurants, 3000 dishes.
- Tests: `tests/seed.test.ts` (3 pass, typecheck passes)

## Run it
1. Put `DATABASE_URL` in `.env` (never commit or print it). The dataset goes in `data/raw/`, which git ignores.
2. `npm install`, then `npm run seed` (safe to repeat), then `npm test`.

## Not built yet
Search with filters and ETA, menus, carts, preview and place order, order status simulator, closed-restaurant check. No API routes except `/health`.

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
