// Needs DATABASE_URL and a seeded schema. Creates its own users and deletes them at the end.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/token.js";
import { searchDishes, Trie } from "../src/commerce/search.js";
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
  await pool.query("delete from users where id = any($1)", [rows.map((r) => r.user_id)]);
  server.close();
  await pool.end();
});

async function newUser(diet: string, allergens: string[], city = "Bengaluru") {
  const res = await fetch(`${base}/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet, allergens, city }),
  });
  const { token } = (await res.json()) as { token: string };
  tokens.push(token);
  return token;
}

async function get(path: string, token?: string) {
  const res = await fetch(base + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.status, text: await res.text() };
}

test("search and menu need a token", async () => {
  assert.equal((await get("/restaurants")).status, 401);
  assert.equal((await get("/restaurants/R001/menu")).status, 401);
});

test("a jain user with a dairy allergy never sees a blocked dish", async () => {
  const token = await newUser("jain", ["dairy"]);
  const started = Date.now();
  const search = await get("/restaurants", token);
  console.log(`search took ${Date.now() - started} ms`);
  const { restaurants } = JSON.parse(search.text);
  assert.ok(restaurants.length > 0);
  assert.ok(restaurants.every((r: any) => r.city === "Bengaluru"));
  assert.ok(!search.text.includes("description"));

  const menu = JSON.parse((await get(`/restaurants/${restaurants[0].id}/menu`, token)).text);
  const ids = menu.dishes.map((d: any) => d.id);
  const bad = await pool.query(
    "select count(*)::int as n from dishes where id = any($1) and (not jain_friendly or 'dairy' = any(allergens))",
    [ids],
  );
  assert.equal(bad.rows[0].n, 0);
  assert.equal(menu.dishes.length + menu.hidden_count, 25);
});

test("filters work and bad input is refused", async () => {
  const token = await newUser("nonveg", []);
  const { restaurants } = JSON.parse((await get("/restaurants?cuisine=biryani&min_rating=4&max_eta=60", token)).text);
  assert.ok(restaurants.every((r: any) => r.rating >= 4 && r.eta_minutes <= 60));
  assert.equal((await get("/restaurants?min_rating=abc", token)).status, 400);
  assert.equal((await get("/restaurants?city=Delhi", token)).status, 400);
  assert.equal((await get("/restaurants/R999/menu", token)).status, 404);
});

test("the trie finds a word from its start or with a wrong letter", () => {
  const trie = new Trie();
  for (const word of ["paratha", "paneer", "biryani", "dosa"]) trie.add(word);
  assert.deepEqual(trie.find("parotha"), ["paratha"]);
  assert.deepEqual(trie.find("panner"), ["paneer"]);
  assert.deepEqual(trie.find("biriyani"), ["biryani"]);
  assert.deepEqual(trie.find("bir"), ["biryani"]);
  assert.deepEqual(trie.find("pizza"), []);
});

test("a search understands dishes, courses and heat", () => {
  const row = (name: string, dish_name: string, spice_level: number) => ({ name, cuisine: "Street Food", dish_name, spice_level });
  const rows = [
    row("Sweet Corner", "Masala Dosa", 2),
    row("Biryani Express", "Gulab Jamun", 1),
    row("Desi Cafe", "Egg Biryani", 4),
    row("Desi Cafe", "Pani Puri", 3),
  ];
  const dishes = (q: string) => searchDishes(rows, q).rows.map((r) => r.dish_name);
  assert.deepEqual(dishes("spicy dinner under 300"), ["Egg Biryani"]); // no sweets, no snacks
  assert.deepEqual(dishes("sweets"), ["Gulab Jamun"]);
  assert.deepEqual(searchDishes([{ ...rows[0]!, dish_name: "Prawn Curry" }], "prawn curry").rows.length, 1);
  assert.deepEqual(dishes("sweets for two people"), ["Gulab Jamun"]); // filler words do not empty the result
  assert.deepEqual(dishes("pizza for two"), []); // a dish that is not there stays not found
  assert.deepEqual(dishes("crispy dosa"), ["Masala Dosa"]);
  assert.deepEqual(dishes("biryani"), ["Egg Biryani"]); // the dish, not "Biryani Express"
  assert.deepEqual(dishes("sweet corner"), ["Masala Dosa"]); // a restaurant's whole name
  assert.deepEqual(dishes("pizza"), []);
  // Diet words are in no name; the profile already filters for them.
  assert.deepEqual(dishes("light jain lunch"), dishes("lunch"));
  assert.equal(dishes("jain food, gluten free").length, rows.length);
});
