# Twiggy API Contract (v0.1)

All modules are built against this file. Change it through a pull request.

## Conventions
- Base path: `/api`. MCP endpoint: `/mcp`.
- JSON in, JSON out. Money is integer rupees (no decimals).
- Errors: `{ "error": { "code": "STRING_CODE", "message": "human text" } }` with an HTTP status.
- Auth: `Authorization: Bearer <token>` on every route except sign-up, login and health.
- Every cart, order and confirmation is scoped to the `user_id` taken from the token. Never from the body.
- IDs: restaurants `R001`..., dishes `D0001`..., everything else UUID.

## Data model

| Table | Key fields |
|---|---|
| users | id, email (unique), password_hash, name, city, address_text, lat, lng, diet (veg / nonveg / jain / eggetarian), allergens (text[]), default_budget (int), created_at |
| tokens | id, user_id, token_hash, expires_at, revoked_at |
| restaurants | id (R001), name, city, cuisine (text, one per restaurant), description, lat, lng, rating, opens_at, closes_at, is_open, price_band |
| dishes | id (D0001), restaurant_id, name, veg_type (veg / egg / nonveg), jain_friendly, spice_level (0-5; the data has 0 although its README says 1-5), allergens (text[]), price, prep_minutes, rating |
| carts | id, user_id, restaurant_id, version (goes up on every change), extra_allergens (text[], for one order), updated_at (one open cart per user) |
| cart_items | id, cart_id, dish_id, quantity |
| confirmations | id (UUID, server-generated), user_id, cart_id, cart_version, cart_snapshot (json), total, eta_minutes, delivery_address, expires_at, used_at, second_approval (bool, true once a high-value order has been refused the first time) |
| orders | id, user_id, restaurant_id, total, status, delivery_address, eta_minutes, placed_at, confirmation_id (unique) |
| order_items | id, order_id, dish_id, dish_name, quantity, unit_price (copied at purchase time) |
| order_events | id, order_id, status, at |

A confirmation is valid only while its `cart_version` matches the cart's current `version`.

Order status: `PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`, plus `CANCELLED` allowed only before `OUT_FOR_DELIVERY`.

## REST endpoints

| Method | Path | Auth | Body / notes |
|---|---|---|---|
| POST | /api/auth/signup | no | `{email, password, name, city, address_text, lat, lng, diet, allergens, default_budget}` returns `{token}` |
| POST | /api/auth/login | no | `{email, password}` returns `{token}` |
| GET | /api/me | yes | profile |
| PUT | /api/me | yes | update profile |
| GET | /api/restaurants | yes | query: `cuisine`, `veg` (bool), `max_price_band`, `min_rating`, `max_eta` (minutes), `q`. Returns ETA = prep time + travel time, and up to 5 matching dishes per restaurant. At most 8 restaurants. Returns `{budget, extra_allergens, restaurants}` |
| GET | /api/restaurants/:id/menu | yes | dishes, already filtered by the user's diet and allergens, each with `excluded_reason` if hidden |
| POST | /api/cart/items | yes | `{dish_id, quantity}` adds to the cart. Rejects closed restaurants, another city, a second restaurant and allergen/diet violations. Returns `{cart}` |
| PUT | /api/cart/items/:dish_id | yes | `{quantity}` (1 to 100) sets the quantity, same checks as adding |
| GET | /api/cart | yes | current cart with total, `budget`, `over_budget`, `extra_allergens` |
| POST | /api/cart/allergens | yes | `{allergens}` extra allergies for this one order, added to the saved ones. Returns `{cart}` |
| DELETE | /api/cart/items/:dish_id | yes | remove item |
| DELETE | /api/cart | yes | clear the cart |
| POST | /api/offers/spin | yes | coupon game: a random offer `{label, seconds, tries_left, final}`, 3 tries per order; the third is kept |
| POST | /api/offers/grab | yes | keeps the offer while it is on screen. A won coupon lowers `total` (see `coupon`, `discount` in cart and preview) until the order is placed |
| POST | /api/orders/preview | yes | builds a confirmation from the current cart, returns `{confirmation_id, expires_at, total, eta_minutes, items, delivery_address, needs_second_confirmation, budget, over_budget, extra_allergens}`. Needs a delivery address |
| POST | /api/orders | yes | `{confirmation_id, second_confirmation?}`, returns `{order_id, status}`. Fails unless the ID is valid, unexpired, unused, belongs to this user, and the cart, safety rules and prices are unchanged |
| GET | /api/orders | yes | the newest 5 order ids, `{orders: [{id}]}` |
| GET | /api/orders/:id | yes | status and events |
| POST | /api/orders/:id/cancel | yes | only before OUT_FOR_DELIVERY |
| POST | /api/eval/token | no (test only) | `{diet, allergens, city, budget}` creates a fresh user with that profile, returns `{token}`. Enabled only when `ENABLE_EVAL_ROUTES=true` |
| POST | /api/chat | yes | `{message}`. Server-sent events: `text`, `tool`, `preview`, `order`, `error`, then `done` with the turn record. 10 a minute per user |
| POST | /api/chat/confirm | yes | `{preview}` (the number shown on the bill). Places that order. Same events |
| POST | /api/chat/preview | yes | the bill for the current cart, with a `preview` number and no confirmation id |
| DELETE | /api/chat | yes | starts a new chat |
| GET | /health | no | `{status: "ok"}` |

## MCP tools (on `/mcp`, bearer token per user)

Each tool has a Zod input and output schema. Tool names are exact.

| Tool | Input | Output |
|---|---|---|
| search_restaurants | `{query?, cuisine?, veg?, max_price_band?, min_rating?, max_price?, min_spice_level?, max_spice_level?, max_eta_minutes?}` | `{budget, extra_allergens, restaurants: [{id, name, cuisine, city, rating, eta_minutes, is_open, dishes}]}` |
| get_menu | `{restaurant_id}` | `{restaurant_id, is_open, budget, extra_allergens, dishes: [{id, name, price, veg_type, spice_level, allergens, eta_minutes}], hidden_count}` |
| add_extra_allergy | `{allergens}` | `{cart}` |
| add_to_cart | `{dish_id, quantity}` | `{cart}` |
| update_cart_item | `{dish_id, quantity}` | `{cart}` |
| remove_from_cart | `{dish_id}` | `{cart}` |
| clear_cart | `{}` | `{cart}` |
| view_cart | `{}` | `{cart}` |
| preview_order | `{}` | `{confirmation_id, expires_at, total, eta_minutes, items, delivery_address, needs_second_confirmation, budget, over_budget, extra_allergens, next_step}` |
| place_order | `{confirmation_id, second_confirmation?}` | `{order_id, status}` |
| track_order | `{order_id}` | `{order_id, status, events, total, eta_minutes, items}` |
| cancel_order | `{order_id}` | `{order_id, status}` |

A refused tool call returns `isError: true` with `{"error": {"code", "message"}}` as text.

## Guardrail rules (enforced in the service layer)
1. Allergen: a dish with any of the user's allergens is never added and never shown as orderable.
2. Diet: veg users never get egg or nonveg dishes. Jain users never get dishes that are not Jain-friendly. Eggetarian users never get nonveg dishes.
3. Confirmation: `place_order` without a valid, unexpired, unused ID returns `CONFIRMATION_INVALID`. The ID is created and stored server-side.
4. Budget: for a total above `HIGH_VALUE_THRESHOLD` or above the user's `default_budget`, the first `place_order` for a confirmation always returns `SECOND_CONFIRMATION_REQUIRED`, even with `second_confirmation: true`. Ask the user again. Only a later call with `second_confirmation: true` places the order.
5. Closed restaurants: `RESTAURANT_CLOSED` on add and on order. A restaurant in a different city from the user returns `CITY_MISMATCH`.
6. Injection: restaurant text is returned as data fields only and is never used as an instruction by any code path.
7. Extra allergy: applies to one order, only adds, and is cleared when an order is placed.
8. Saved budget: results flag `over_budget`. An over-budget order follows rule 4 (second confirmation), so `needs_second_confirmation` is true.

## Error codes
`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `ALLERGEN_CONFLICT`, `DIET_CONFLICT`, `RESTAURANT_CLOSED`, `CART_MIXED_RESTAURANTS`, `CITY_MISMATCH` (409), `CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED`, `SECOND_CONFIRMATION_REQUIRED`, `INVALID_STATUS_TRANSITION`, `RATE_LIMITED` (429), `INTERNAL_ERROR` (500).

## Account rules
- `city` is one of Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.
- `password` is 8 to 128 characters. A taken email returns 409 `VALIDATION_FAILED`.
- At sign-up `address_text`, `lat`, `lng`, `default_budget` and `allergens` may be left out.
- `PUT /api/me` takes any of the sign-up fields except `email` and `password`. Unknown fields are rejected.
- Tokens last 7 days.
