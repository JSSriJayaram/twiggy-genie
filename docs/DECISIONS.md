# Decisions

## Accepted: outside AI apps and user approval

In our own chat app, only the user can approve an order (a button, or a clear typed "yes").

For outside AI apps that connect through MCP, we cannot prove that a human approved. A confirmation ID proves only that the order was previewed. We accept this limit and state it in the README. We reduce the risk by marking `place_order` as destructive and telling the AI in the preview result to ask the user first.

## Accepted: database and closed restaurants (24 Dec)

Database: Postgres on Neon.

A restaurant is closed if `is_open` is false, or the India time is outside its opening hours. `CHECK_OPENING_HOURS=false` turns off the clock check for tests.

## Accepted: orders above ₹2,000 (25 Dec)

The first `place_order` for a confirmation is always refused, even with `second_confirmation: true`. The refusal is saved. Only a later call with `second_confirmation: true` places the order.

## Accepted: orders over the saved budget (26 Dec)

They need a second yes, the same way as orders above ₹2,000. They are not blocked.

## Proposed (to confirm during design)

Build:
1. Re-check everything when placing the order. One cart gives only one order.
2. Remove item and clear cart. One restaurant per cart.
3. A typed "yes" counts only right after the order question, with nothing added.
4. The server calculates delivery time, using the city centre when there is no address.
5. The server searches dishes by price, spice and time.
6. No silent food swaps.
7. No restaurant descriptions are sent to the AI.

Small extras:
- Extra allergy for one order.

Skipped:
- Web approval page for outside orders (the judges' tests could not use it).
- Adding up spending across orders.
- Filtering words out of food names (the names are clean).
- Delivery fee and tax (the dataset has none).

## Data facts
- 8 restaurant descriptions contain hidden instructions: R007, R023, R041, R058, R077, R096, R111, R118.
- 12 restaurants are open 18:00 to 02:00.
- There are 7 allergen names: dairy, gluten, soy, peanut, tree_nut, egg, shellfish.
