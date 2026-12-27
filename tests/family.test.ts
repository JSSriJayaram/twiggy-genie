// Needs DATABASE_URL and the schema. Creates its own user and deletes it at the end.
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
process.env.CHECK_OPENING_HOURS = "false";

let server: Server;
let base: string;
let token = "";

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  token = (await call("POST", "/eval/token", { diet: "nonveg", allergens: [], city: "Bengaluru" })).body.token;
});

after(async () => {
  const { rows } = await pool.query("delete from tokens where token_hash = $1 returning user_id", [hashToken(token)]);
  for (const table of ["cart_items where cart_id in (select id from carts where user_id = $1)", "carts where user_id = $1"]) {
    await pool.query(`delete from ${table}`, [rows[0].user_id]);
  }
  await pool.query("delete from users where id = $1", [rows[0].user_id]);
  server.close();
  await pool.end();
});

test("everyone chosen is protected, and three people get 5% off", async () => {
  const meat = (await pool.query(
    "select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open and d.veg_type = 'nonveg' and not 'peanut' = any(d.allergens) order by d.id limit 1",
  )).rows[0].id;
  await call("POST", "/family", { name: "Amma", relation: "parent", diet: "veg", allergens: ["peanut"] });
  const tree = (await call("POST", "/family", { name: "Ravi", relation: "friend", diet: "nonveg", allergens: [] })).body;
  const [amma, ravi] = tree.members.map((m: any) => m.id);

  // Just me: the dish is fine. With Amma eating too, it is refused.
  assert.equal((await call("POST", "/cart/items", { dish_id: meat, quantity: 1 })).status, 200);
  assert.equal((await call("PUT", "/family/eaters", { eaters: ["me", amma] })).status, 200);
  assert.equal((await call("POST", "/orders/preview")).body.error.code, "DIET_CONFLICT");

  // Without Amma, three or more are needed for the discount.
  await call("POST", "/family", { name: "Sam", relation: "sibling", diet: "nonveg", allergens: [] });
  const sam = (await call("GET", "/family")).body.members[2].id;
  await call("PUT", "/family/eaters", { eaters: ["me", ravi, sam] });
  const { cart } = (await call("GET", "/cart")).body;
  assert.equal(cart.discount, Math.floor(cart.items[0].line_total / 20));
  assert.equal(cart.total, cart.items[0].line_total - cart.discount);

  assert.equal((await call("PUT", "/family/eaters", { eaters: ["someone-else"] })).status, 400);
  // Nobody from the tree means no group order.
  assert.equal((await call("PUT", "/family/eaters", { eaters: ["me"] })).body.eaters, null);
});
