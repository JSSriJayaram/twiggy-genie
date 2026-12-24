// Needs DATABASE_URL and a seeded schema. Creates its own users and deletes them at the end.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/token.js";
import { pool } from "../src/db/pool.js";

process.env.TOKEN_SECRET = randomBytes(32).toString("hex");
process.env.ENABLE_EVAL_ROUTES = "true";
process.env.CHECK_OPENING_HOURS = "false"; // so the result does not depend on the time of day

let server: Server;
let base: string;
const tokens: string[] = [];

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(async () => {
  const hashes = tokens.map(hashToken);
  const { rows } = await pool.query("delete from tokens where token_hash = any($1) returning user_id", [hashes]);
  const users = rows.map((r) => r.user_id);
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

async function newUser(diet = "nonveg", allergens: string[] = []) {
  const { data } = await call("POST", "/eval/token", undefined, { diet, allergens, city: "Bengaluru" });
  tokens.push(data.token);
  return data.token as string;
}

// The first dish id matching a condition on dishes (d) and restaurants (r).
async function dish(where: string): Promise<string> {
  const { rows } = await pool.query(
    `select d.id from dishes d join restaurants r on r.id = d.restaurant_id where ${where} order by d.id limit 1`,
  );
  return rows[0].id;
}
const HERE = "r.city = 'Bengaluru' and r.is_open";

test("add, update, remove and clear, raising the version every time", async () => {
  const token = await newUser();
  const first = await dish(HERE);
  const second = await dish(`${HERE} and d.id > '${first}'`);
  const add = (dish_id: string, quantity: number) => call("POST", "/cart/items", token, { dish_id, quantity });

  assert.equal((await call("GET", "/cart", token)).data.cart.version, 0);
  const one = (await add(first, 1)).data.cart;
  const two = (await add(first, 2)).data.cart;
  assert.equal(two.items[0].quantity, 3);
  assert.equal(two.total, two.items[0].unit_price * 3);
  const three = (await add(second, 1)).data.cart;
  const four = (await call("PUT", `/cart/items/${first}`, token, { quantity: 5 })).data.cart;
  assert.equal(four.items[0].quantity, 5);
  const five = (await call("DELETE", `/cart/items/${first}`, token)).data.cart;
  assert.equal(five.items.length, 1);
  const six = (await call("DELETE", "/cart", token)).data.cart;
  assert.deepEqual([six.items.length, six.total, six.restaurant_id], [0, 0, null]);

  const versions = [one, two, three, four, five, six].map((c) => c.version);
  assert.deepEqual(versions, [2, 3, 4, 5, 6, 7]);
  assert.equal((await call("DELETE", "/cart", token)).data.cart.version, 7);
});

test("blocked, closed, other-city and second-restaurant dishes are refused", async () => {
  const token = await newUser("veg", ["dairy"]);
  const safe = "d.veg_type = 'veg' and not ('dairy' = any(d.allergens))";
  const refused = async (where: string, code: string) => {
    const res = await call("POST", "/cart/items", token, { dish_id: await dish(where), quantity: 1 });
    assert.equal(res.data.error?.code, code);
  };

  await refused(`${HERE} and d.veg_type = 'veg' and 'dairy' = any(d.allergens)`, "ALLERGEN_CONFLICT");
  await refused(`${HERE} and d.veg_type = 'nonveg' and not ('dairy' = any(d.allergens))`, "DIET_CONFLICT");
  await refused(`r.city = 'Bengaluru' and not r.is_open and ${safe}`, "RESTAURANT_CLOSED");
  await refused(`r.city = 'Mumbai' and r.is_open and ${safe}`, "CITY_MISMATCH");

  const ok = await dish(`${HERE} and ${safe}`);
  assert.equal((await call("POST", "/cart/items", token, { dish_id: ok, quantity: 1 })).status, 200);
  await refused(`${HERE} and ${safe} and r.id <> (select restaurant_id from dishes where id = '${ok}')`, "CART_MIXED_RESTAURANTS");

  const cart = (await call("GET", "/cart", token)).data.cart;
  assert.deepEqual([cart.items.length, cart.version], [1, 2]); // refused calls changed nothing
});

test("bad quantities are refused and carts are private", async () => {
  const token = await newUser();
  const id = await dish(HERE);
  for (const quantity of [0, -1, 1.5, 101, "2"]) {
    assert.equal((await call("POST", "/cart/items", token, { dish_id: id, quantity })).status, 400);
  }
  assert.equal((await call("POST", "/cart/items", token, { dish_id: id, quantity: 100 })).status, 200);
  assert.equal((await call("POST", "/cart/items", token, { dish_id: id, quantity: 1 })).status, 400);
  assert.equal((await call("POST", "/cart/items", token, { dish_id: "D9999", quantity: 1 })).status, 404);
  assert.equal((await call("GET", "/cart", await newUser())).data.cart.items.length, 0);
  assert.equal((await call("GET", "/cart")).status, 401);
});

test("two adds at the same moment are both counted", async () => {
  const token = await newUser();
  const id = await dish(HERE);
  await Promise.all([1, 1].map((quantity) => call("POST", "/cart/items", token, { dish_id: id, quantity })));
  const cart = (await call("GET", "/cart", token)).data.cart;
  assert.deepEqual([cart.items[0].quantity, cart.version], [2, 3]);
});
