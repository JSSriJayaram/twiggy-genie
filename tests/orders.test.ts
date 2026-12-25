// Needs DATABASE_URL and a seeded schema. Creates its own users and deletes them at the end.
// It never changes restaurants or dishes, because other people share this database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/token.js";
import { addItem } from "../src/commerce/cart.js";
import { cancelOrder, getOrder, placeOrder, previewOrder } from "../src/commerce/orders.js";
import { pool } from "../src/db/pool.js";

process.env.TOKEN_SECRET = randomBytes(32).toString("hex");
process.env.ENABLE_EVAL_ROUTES = "true";
process.env.CHECK_OPENING_HOURS = "false";
process.env.HIGH_VALUE_THRESHOLD = "2000";
process.env.CONFIRMATION_TTL_MINUTES = "10";
process.env.SIM_SECONDS_PER_MINUTE = "60";

let server: Server;
let base: string;
const tokens: string[] = [];
let dishId: string; // an open Bengaluru dish

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  dishId = (
    await pool.query(
      `select d.id from dishes d join restaurants r on r.id = d.restaurant_id
       where r.city = 'Bengaluru' and r.is_open and r.opens_at = '10:00' order by d.id limit 1`,
    )
  ).rows[0].id;
});

after(async () => {
  const { rows } = await pool.query("delete from tokens where token_hash = any($1) returning user_id", [tokens.map(hashToken)]);
  const users = rows.map((r) => r.user_id);
  const orders = "select id from orders where user_id = any($1)";
  await pool.query(`delete from order_events where order_id in (${orders})`, [users]);
  await pool.query(`delete from order_items where order_id in (${orders})`, [users]);
  await pool.query("delete from orders where user_id = any($1)", [users]);
  await pool.query("delete from confirmations where user_id = any($1)", [users]);
  await pool.query("delete from cart_items where cart_id in (select id from carts where user_id = any($1))", [users]);
  await pool.query("delete from carts where user_id = any($1)", [users]);
  await pool.query("delete from users where id = any($1)", [users]);
  server.close();
  await pool.end();
});

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as any };
}

// A new user with one dish in the cart.
async function shopper(quantity = 1) {
  const { data } = await call("POST", "/eval/token", undefined, { diet: "nonveg", allergens: [], city: "Bengaluru" });
  tokens.push(data.token);
  const token: string = data.token;
  const userId: string = (await pool.query("select user_id from tokens where token_hash = $1", [hashToken(token)])).rows[0].user_id;
  if (quantity) await call("POST", "/cart/items", token, { dish_id: dishId, quantity });
  return { token, userId };
}
const preview = async (token: string) => (await call("POST", "/orders/preview", token)).data;
const place = (token: string, confirmation_id: string, second_confirmation?: boolean) =>
  call("POST", "/orders", token, { confirmation_id, second_confirmation });
const orderCount = async (userId: string) =>
  (await pool.query("select count(*)::int as n from orders where user_id = $1", [userId])).rows[0].n;

test("preview then place creates one order, and the id cannot be reused", async () => {
  const { token, userId } = await shopper(2);
  const bill = await preview(token);
  assert.equal(bill.needs_second_confirmation, false);
  const first = await place(token, bill.confirmation_id);
  assert.equal(first.data.status, "PLACED");
  assert.equal((await place(token, bill.confirmation_id)).data.error.code, "CONFIRMATION_INVALID");
  assert.equal(await orderCount(userId), 1);
  assert.equal((await call("GET", "/cart", token)).data.cart.items.length, 0);

  const order = (await call("GET", `/orders/${first.data.order_id}`, token)).data;
  assert.equal(order.total, bill.total);
  assert.equal(order.items[0].quantity, 2);
  const stranger = await shopper(0);
  assert.equal((await call("GET", `/orders/${first.data.order_id}`, stranger.token)).status, 404);
  assert.equal((await call("POST", `/orders/${first.data.order_id}/cancel`, stranger.token)).status, 404);
});

test("made-up, someone else's and expired confirmation ids are refused", async () => {
  const a = await shopper();
  const b = await shopper();
  const bill = await preview(a.token);
  for (const id of ["nonsense", "00000000-0000-0000-0000-000000000000"]) {
    assert.equal((await place(a.token, id)).data.error.code, "CONFIRMATION_INVALID");
  }
  assert.equal((await place(b.token, bill.confirmation_id)).data.error.code, "CONFIRMATION_INVALID");
  await pool.query("update confirmations set expires_at = now() - interval '1 second' where id = $1", [bill.confirmation_id]);
  assert.equal((await place(a.token, bill.confirmation_id)).data.error.code, "CONFIRMATION_EXPIRED");
  assert.equal((await orderCount(a.userId)) + (await orderCount(b.userId)), 0);
});

test("a changed cart, a new allergy or a changed price stops the order", async () => {
  const a = await shopper();
  const bill = await preview(a.token);
  await call("POST", "/cart/items", a.token, { dish_id: dishId, quantity: 1 });
  assert.equal((await place(a.token, bill.confirmation_id)).data.error.code, "CONFIRMATION_INVALID");

  // The allergy is added after the preview. The cart version does not change.
  const allergen = (await pool.query("select allergens from dishes where id = $1", [dishId])).rows[0].allergens;
  const second = await preview(a.token);
  await pool.query("update users set allergens = $2, diet = $3 where id = $1", [a.userId, allergen, allergen.length ? "nonveg" : "jain"]);
  const refused = (await place(a.token, second.confirmation_id)).data.error.code;
  assert.ok(["ALLERGEN_CONFLICT", "DIET_CONFLICT"].includes(refused), refused);
  await pool.query("update users set allergens = '{}', diet = 'nonveg' where id = $1", [a.userId]);

  // Pretend the price on the bill was different from today's price.
  await pool.query("update confirmations set total = total - 1 where id = $1", [second.confirmation_id]);
  assert.equal((await place(a.token, second.confirmation_id)).data.error.code, "CONFIRMATION_INVALID");
  assert.equal(await orderCount(a.userId), 0);
});

test("two place_order calls at once make only one order", async () => {
  const { token, userId } = await shopper();
  const bill = await preview(token);
  const results = await Promise.all([place(token, bill.confirmation_id), place(token, bill.confirmation_id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await orderCount(userId), 1);
});

test("above 2000 rupees needs a second confirmation", async () => {
  const { token, userId } = await shopper(30);
  const bill = await preview(token);
  assert.ok(bill.total > 2000);
  assert.equal(bill.needs_second_confirmation, true);
  const refused = async (flag?: boolean) =>
    assert.equal((await place(token, bill.confirmation_id, flag)).data.error.code, "SECOND_CONFIRMATION_REQUIRED");
  const saved = async () =>
    (await pool.query("select second_approval, used_at from confirmations where id = $1", [bill.confirmation_id])).rows[0];

  await refused(true); // the first try is refused even with the flag
  assert.deepEqual(await saved(), { second_approval: true, used_at: null }); // saved despite the error
  await refused(); // a later try still needs the flag
  await refused(false);
  assert.equal(await orderCount(userId), 0);
  assert.equal((await place(token, bill.confirmation_id, true)).status, 200);
  assert.equal(await orderCount(userId), 1);
});

test("a restaurant that closes after the preview takes no order", async () => {
  const { userId } = await shopper(0);
  const at = (ist: string) => new Date(`2026-12-24T${ist}:00+05:30`);
  process.env.CHECK_OPENING_HOURS = "true";
  try {
    await addItem(userId, dishId, 1, at("22:50"));
    const bill = await previewOrder(userId, at("22:55")); // closes at 23:00
    await assert.rejects(placeOrder(userId, bill.confirmation_id, false, at("23:01")), { code: "RESTAURANT_CLOSED" });
    assert.equal(await orderCount(userId), 0);
  } finally {
    process.env.CHECK_OPENING_HOURS = "false";
  }
});

test("status moves with time, and cancel works only before out for delivery", async () => {
  const { userId } = await shopper();
  const start = new Date();
  const later = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
  const order = async () => {
    await addItem(userId, dishId, 1, start);
    const bill = await previewOrder(userId, start);
    return (await placeOrder(userId, bill.confirmation_id, false, start)).order_id;
  };

  const first = await order();
  assert.equal((await getOrder(userId, first, start)).status, "PLACED");
  assert.equal((await getOrder(userId, first, later(2))).status, "ACCEPTED");
  const done = await getOrder(userId, first, later(600));
  assert.deepEqual(done.events.map((e: any) => e.status), ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  await assert.rejects(cancelOrder(userId, first, later(600)), { code: "INVALID_STATUS_TRANSITION" });

  const second = await order();
  assert.equal((await cancelOrder(userId, second, later(3))).status, "CANCELLED");
  assert.equal((await getOrder(userId, second, later(600))).status, "CANCELLED");
  await assert.rejects(cancelOrder(userId, second, later(3)), { code: "INVALID_STATUS_TRANSITION" });

  // Nobody has looked since it was placed, yet cancel must still see that it has left.
  const third = await order();
  await assert.rejects(cancelOrder(userId, third, later(600)), { code: "INVALID_STATUS_TRANSITION" });
});
