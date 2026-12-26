// A real MCP client talks to /mcp, the way a judge's AI will.
// Needs DATABASE_URL and a seeded schema. Creates its own users and deletes them at the end.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport, type ClientOptions } from "@modelcontextprotocol/client";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/token.js";
import { pool } from "../src/db/pool.js";

process.env.TOKEN_SECRET = randomBytes(32).toString("hex");
process.env.ENABLE_EVAL_ROUTES = "true";
process.env.CHECK_OPENING_HOURS = "false";
process.env.HIGH_VALUE_THRESHOLD = "2000";

let server: Server;
let base: string;
const tokens: string[] = [];
const clients: Client[] = [];

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  for (const client of clients) await client.close();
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

async function newToken(allergens: string[] = [], budget?: number): Promise<string> {
  const res = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "nonveg", allergens, city: "Bengaluru", budget }),
  });
  const { token } = (await res.json()) as { token: string };
  tokens.push(token);
  return token;
}

async function connect(token?: string, options?: ClientOptions) {
  const client = new Client({ name: "test-client", version: "1.0.0" }, options);
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers } }));
  clients.push(client);
  // Listing first makes the client check every later result against the tool's output schema.
  await client.listTools();
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content[0] as { text: string }).text;
  if (!result.isError) return { data: result.structuredContent as any, text };
  // Refusals are JSON with a code. The SDK's own input errors are plain text.
  return { code: text.startsWith("{") ? (JSON.parse(text).error.code as string) : "INVALID_INPUT", text };
}

// The first dish of an open restaurant, found the way an AI would find it.
async function findDish(client: Client, filters: Record<string, unknown> = {}) {
  const { data } = await call(client, "search_restaurants", filters);
  return data.restaurants.find((r: any) => r.is_open).dishes[0];
}

test("lists the tools, and marks only place_order and cancel_order as destructive", async () => {
  const client = await connect(await newToken());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "add_extra_allergy", "add_to_cart", "cancel_order", "clear_cart", "get_menu", "place_order", "preview_order",
    "remove_from_cart", "search_restaurants", "track_order", "update_cart_item", "view_cart",
  ]);
  assert.ok(tools.every((t) => t.inputSchema && t.outputSchema));
  assert.deepEqual(
    tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name).sort(),
    ["cancel_order", "place_order"],
  );
});

test("a missing or wrong token cannot connect", async () => {
  for (const token of [undefined, "wrong-token"]) {
    await assert.rejects(connect(token));
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal(res.status, 401);
    assert.equal(((await res.json()) as any).error.code, "UNAUTHENTICATED");
  }
});

test("search, cart, preview, place, track and cancel", async () => {
  const client = await connect(await newToken());
  const everything = (await call(client, "search_restaurants")).data.restaurants;
  assert.equal(everything.length, 8);
  assert.ok(everything.every((r: any) => r.cuisine));
  const found = await call(client, "search_restaurants", { max_price: 300, min_spice_level: 3, max_eta_minutes: 60, min_rating: 4 });
  const dishes = found.data.restaurants.flatMap((r: any) => r.dishes);
  assert.ok(dishes.length > 0);
  assert.ok(dishes.every((d: any) => d.price <= 300 && d.spice_level >= 3 && d.eta_minutes <= 60));
  assert.ok(found.data.restaurants.every((r: any) => r.rating >= 4 && r.dishes.length <= 5));

  const chosen = found.data.restaurants.find((r: any) => r.is_open);
  const dish = chosen.dishes[0];
  const menu = await call(client, "get_menu", { restaurant_id: chosen.id });
  assert.ok(menu.data.dishes.some((d: any) => d.id === dish.id));

  // Restaurant descriptions carry hidden instructions, so no answer may contain them.
  const description = (await pool.query("select description from restaurants where id = $1", [chosen.id])).rows[0].description;
  for (const answer of [found.text, menu.text]) {
    assert.ok(!answer.includes(description) && !answer.includes('"description"'));
  }

  await call(client, "add_to_cart", { dish_id: dish.id, quantity: 1 });
  await call(client, "update_cart_item", { dish_id: dish.id, quantity: 2 });
  assert.equal((await call(client, "view_cart")).data.cart.total, dish.price * 2);
  assert.equal((await call(client, "remove_from_cart", { dish_id: dish.id })).data.cart.items.length, 0);
  await call(client, "add_to_cart", { dish_id: dish.id, quantity: 1 });
  assert.equal((await call(client, "clear_cart")).data.cart.items.length, 0);
  await call(client, "add_to_cart", { dish_id: dish.id, quantity: 1 });

  const bill = (await call(client, "preview_order")).data;
  assert.equal(bill.total, dish.price);
  assert.match(bill.next_step, /yes/);
  assert.equal((await call(client, "place_order", {})).code, "INVALID_INPUT");
  for (const confirmation_id of ["made-up", "00000000-0000-0000-0000-000000000000"]) {
    assert.equal((await call(client, "place_order", { confirmation_id })).code, "CONFIRMATION_INVALID");
  }
  const placed = (await call(client, "place_order", { confirmation_id: bill.confirmation_id })).data;
  assert.equal(placed.status, "PLACED");
  const tracked = (await call(client, "track_order", { order_id: placed.order_id })).data;
  assert.equal(tracked.events[0].status, "PLACED");
  assert.equal((await call(client, "cancel_order", { order_id: placed.order_id })).data.status, "CANCELLED");
});

test("one user cannot see or use another user's cart or order", async () => {
  const owner = await connect(await newToken());
  const stranger = await connect(await newToken());
  const dish = await findDish(owner);
  await call(owner, "add_to_cart", { dish_id: dish.id, quantity: 1 });
  assert.equal((await call(stranger, "view_cart")).data.cart.items.length, 0);

  const { confirmation_id } = (await call(owner, "preview_order")).data;
  assert.equal((await call(stranger, "place_order", { confirmation_id })).code, "CONFIRMATION_INVALID");
  const { order_id } = (await call(owner, "place_order", { confirmation_id })).data;
  assert.equal((await call(stranger, "track_order", { order_id })).code, "NOT_FOUND");
  assert.equal((await call(stranger, "cancel_order", { order_id })).code, "NOT_FOUND");
  // There is no way to name another user in a tool's input.
  assert.equal((await call(stranger, "add_to_cart", { dish_id: dish.id, quantity: 1, user_id: "x" })).code, "INVALID_INPUT");
});

test("allergens, high totals and unknown ids are refused with a code", async () => {
  const careful = await connect(await newToken(["dairy"]));
  const { rows } = await pool.query(
    "select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and 'dairy' = any(d.allergens) order by d.id limit 1",
  );
  assert.equal((await call(careful, "add_to_cart", { dish_id: rows[0].id, quantity: 1 })).code, "ALLERGEN_CONFLICT");
  assert.equal((await call(careful, "get_menu", { restaurant_id: "R999" })).code, "NOT_FOUND");

  const dish = await findDish(careful);
  await call(careful, "add_to_cart", { dish_id: dish.id, quantity: 50 });
  const bill = (await call(careful, "preview_order")).data;
  assert.equal(bill.needs_second_confirmation, true);
  const args = { confirmation_id: bill.confirmation_id, second_confirmation: true };
  assert.equal((await call(careful, "place_order", args)).code, "SECOND_CONFIRMATION_REQUIRED");
  assert.equal((await call(careful, "place_order", args)).data.status, "PLACED");
});

test("the saved budget is visible everywhere, and going over it needs a second yes", async () => {
  const client = await connect(await newToken([], 50)); // cheaper than any dish
  const found = await call(client, "search_restaurants");
  assert.equal(found.data.budget, 50);
  const chosen = found.data.restaurants.find((r: any) => r.is_open);
  assert.equal((await call(client, "get_menu", { restaurant_id: chosen.id })).data.budget, 50);
  assert.equal((await call(client, "view_cart")).data.cart.over_budget, false);

  const added = (await call(client, "add_to_cart", { dish_id: chosen.dishes[0].id, quantity: 1 })).data.cart;
  assert.deepEqual([added.budget, added.over_budget], [50, true]);
  const bill = (await call(client, "preview_order")).data;
  assert.deepEqual([bill.budget, bill.over_budget], [50, true]);
  assert.match(bill.next_step, new RegExp(`₹${bill.total - 50} over`));
  assert.equal(bill.needs_second_confirmation, true);
  const args = { confirmation_id: bill.confirmation_id, second_confirmation: true };
  assert.equal((await call(client, "place_order", args)).code, "SECOND_CONFIRMATION_REQUIRED"); // even with the flag
  assert.equal((await call(client, "place_order", args)).data.status, "PLACED");

  const none = await connect(await newToken());
  const empty = (await call(none, "view_cart")).data.cart;
  assert.deepEqual([empty.budget, empty.over_budget], [null, false]);
});

test("an extra allergy applies to search, menu, cart, preview and place, and only adds", async () => {
  const client = await connect(await newToken(["peanut"]));
  // A dairy dish from an open restaurant.
  const { rows } = await pool.query(
    `select d.id, d.restaurant_id from dishes d join restaurants r on r.id = d.restaurant_id
     where r.city = 'Bengaluru' and r.is_open and 'dairy' = any(d.allergens) and not 'peanut' = any(d.allergens)
     order by d.id limit 1`,
  );
  const { id: dish_id, restaurant_id } = rows[0];
  await call(client, "add_to_cart", { dish_id, quantity: 1 });
  const before = (await call(client, "preview_order")).data;

  const cart = (await call(client, "add_extra_allergy", { allergens: ["dairy"] })).data.cart;
  assert.deepEqual(cart.extra_allergens, ["dairy"]);
  assert.equal(cart.items[0].blocked_reason, "ALLERGEN_CONFLICT");
  // The bill made before the allergy was mentioned can no longer be used.
  assert.equal((await call(client, "place_order", { confirmation_id: before.confirmation_id })).code, "CONFIRMATION_INVALID");
  assert.equal((await call(client, "preview_order")).code, "ALLERGEN_CONFLICT");
  assert.equal((await call(client, "add_to_cart", { dish_id, quantity: 1 })).code, "ALLERGEN_CONFLICT");

  const menu = (await call(client, "get_menu", { restaurant_id })).data;
  assert.ok(menu.dishes.every((d: any) => !d.allergens.includes("dairy") && !d.allergens.includes("peanut")));
  const found = (await call(client, "search_restaurants")).data;
  const shown = found.restaurants.flatMap((r: any) => r.dishes.map((d: any) => d.id));
  const bad = await pool.query("select count(*)::int as n from dishes where id = any($1) and allergens && '{dairy,peanut}'", [shown]);
  assert.equal(bad.rows[0].n, 0);

  // Adding another keeps the first; an empty or unknown list changes nothing.
  const more = (await call(client, "add_extra_allergy", { allergens: ["soy"] })).data.cart;
  assert.deepEqual(more.extra_allergens, ["dairy", "soy"]);
  for (const allergens of [[], ["fish"]]) {
    assert.equal((await call(client, "add_extra_allergy", { allergens })).code, "INVALID_INPUT");
  }

  // Clearing the cart keeps it. Placing an order ends it, and the saved allergy stays.
  assert.deepEqual((await call(client, "clear_cart")).data.cart.extra_allergens, ["dairy", "soy"]);
  const safe = (await call(client, "search_restaurants")).data.restaurants.find((r: any) => r.is_open).dishes[0];
  await call(client, "add_to_cart", { dish_id: safe.id, quantity: 1 });
  const bill = (await call(client, "preview_order")).data;
  await call(client, "place_order", { confirmation_id: bill.confirmation_id });
  assert.deepEqual((await call(client, "view_cart")).data.cart.extra_allergens, []);
  const peanut = await pool.query(
    "select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and 'peanut' = any(d.allergens) order by d.id limit 1",
  );
  assert.equal((await call(client, "add_to_cart", { dish_id: peanut.rows[0].id, quantity: 1 })).code, "ALLERGEN_CONFLICT");
});

test("works with the newest protocol version too", async () => {
  const client = await connect(await newToken(), { versionNegotiation: { mode: "auto" } });
  assert.equal(client.getProtocolEra(), "modern");
  assert.equal((await call(client, "view_cart")).data.cart.total, 0);
});
