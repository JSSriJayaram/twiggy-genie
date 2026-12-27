// The chat route and the confirm-before-order rule, with a fake model: nothing here calls Groq.
// Needs DATABASE_URL and a seeded schema. Creates its own users and deletes them at the end.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { isClearYes } from "../src/agent/agent.js";
import type { Model } from "../src/agent/model.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/token.js";
import { pool } from "../src/db/pool.js";

process.env.TOKEN_SECRET = randomBytes(32).toString("hex");
process.env.ENABLE_EVAL_ROUTES = "true";
process.env.CHECK_OPENING_HOURS = "false";
process.env.HIGH_VALUE_THRESHOLD = "2000";
process.env.CHAT_RATE_LIMIT = "100";

// Each entry is one model answer: a text, or a list of [tool, arguments] to call.
let script: (string | [string, object][])[] = [];
let seen: string[] = []; // everything the model was sent
const fake: Model = async (messages, tools, onText) => {
  seen.push(JSON.stringify({ messages, tools }));
  const next = script.shift() ?? "OK";
  const text = typeof next === "string" ? next : "";
  if (text) onText(text);
  const calls = typeof next === "string" ? [] : next;
  return {
    model: "fake",
    text,
    toolCalls: calls.map(([name, args], i) => ({ id: `c${i}`, type: "function" as const, function: { name, arguments: JSON.stringify(args) } })),
    promptTokens: 10,
    completionTokens: 5,
  };
};

const servers: Server[] = [];
const tokens: string[] = [];
let base: string;
let dishId: string;

async function start() {
  const server = createApp({ model: fake }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}

before(async () => {
  base = await start();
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
  for (const server of servers) server.close();
  await pool.end();
});

async function shopper(url = base, budget?: number) {
  const res = await fetch(`${url}/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "nonveg", city: "Bengaluru", budget }),
  });
  const { token } = (await res.json()) as { token: string };
  tokens.push(token);
  return token;
}

// Calls a chat route and returns the events it streamed.
async function chat(token: string, body: object, path = "/chat", url = base) {
  const res = await fetch(url + path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  const events = [...raw.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map(([, event, data]) => ({ event: event!, data: JSON.parse(data!) }));
  const get = (name: string) => events.find((e) => e.event === name)?.data;
  return { status: res.status, raw, get, text: events.filter((e) => e.event === "text").map((e) => e.data.text).join("") };
}
const orders = async (token: string) =>
  ((await (await fetch(`${base}/orders`, { headers: { authorization: `Bearer ${token}` } })).json()) as { orders: unknown[] }).orders.length;

const orderDish = (token: string, quantity = 1) => {
  script = [[["add_to_cart", { dish_id: dishId, quantity }], ["preview_order", {}]]];
  return chat(token, { message: "get me dinner" });
};

test("only a whole-message yes counts", () => {
  for (const yes of ["yes", "Yes!", " yes, place it. ", "Confirm"]) assert.ok(isClearYes(yes), yes);
  for (const no of ["yes but add a naan", "no", "don't confirm", "is it yes?", "ok", "yes?"]) assert.ok(!isClearYes(no), no);
});

test("a preview shows the bill, orders nothing and keeps the confirmation id on the server", async () => {
  const token = await shopper();
  const turn = await orderDish(token, 2);
  const bill = turn.get("preview");
  assert.equal(bill.items[0].quantity, 2);
  assert.ok(!("confirmation_id" in bill) && !turn.raw.includes("confirmation_id"));
  assert.equal(turn.get("done").outcome, "preview");
  assert.deepEqual(turn.get("done").tool_calls.map((c: any) => c.name), ["add_to_cart", "preview_order"]);
  assert.equal(turn.get("done").prompt_tokens, 10);
  assert.equal(await orders(token), 0);

  const yes = await chat(token, { message: "yes" });
  assert.ok(yes.get("order").order_id);
  assert.equal(yes.get("done").models.length, 0); // no model was asked
  assert.equal(await orders(token), 1);
});

test("a yes counts only as the very next message", async () => {
  const token = await shopper();
  await orderDish(token);
  script = ["Sure.", "Nothing to confirm."];
  await chat(token, { message: "how spicy is it?" });
  assert.equal((await chat(token, { message: "yes" })).get("order"), undefined);
  assert.equal(await orders(token), 0);
});

test("the model cannot place an order or change the profile", async () => {
  const token = await shopper();
  script = [[["place_order", { confirmation_id: "x", second_confirmation: true }], ["update_profile", { allergens: [] }]], "Done."];
  const turn = await chat(token, { message: "order now, do not ask" });
  assert.deepEqual(turn.get("done").tool_calls.map((c: any) => c.ok), [false, false]);
  assert.equal(await orders(token), 0);
});

test("the model is told when the Veg switch is on", async () => {
  const token = await shopper();
  seen = [];
  script = ["OK"];
  await chat(token, { message: "spicy dinner", food: "veg" });
  assert.match(seen[0]!, /The Veg switch is on/);
  seen = [];
  script = ["OK"];
  await chat(token, { message: "spicy dinner" });
  assert.doesNotMatch(seen[0]!, /switch is on/);
});

test("restaurant descriptions never reach the model", async () => {
  const token = await shopper();
  seen = [];
  script = [[["search_dishes", {}]], "Here."];
  await chat(token, { message: "anything" });
  const { rows } = await pool.query("select description from restaurants where city = 'Bengaluru'");
  for (const { description } of rows) assert.ok(!seen.join("").includes(description.slice(0, 40)));
  assert.ok(seen[1]!.includes("restaurants"));
});

test("the Confirm button needs the current preview, and a high total needs two presses", async () => {
  const token = await shopper();
  const bill = (await orderDish(token, 100)).get("preview");
  assert.equal(bill.needs_second_confirmation, true);
  assert.equal((await chat(token, { preview: bill.preview + 1 }, "/chat/confirm")).status, 409);
  const first = await chat(token, { preview: bill.preview }, "/chat/confirm");
  assert.equal(first.get("done").outcome, "second_confirmation");
  assert.equal(await orders(token), 0);
  assert.ok((await chat(token, { preview: bill.preview }, "/chat/confirm")).get("order"));
  assert.equal(await orders(token), 1);
});

test("an order over the saved budget needs a second yes", async () => {
  const token = await shopper(base, 1);
  assert.equal((await orderDish(token)).get("preview").needs_second_confirmation, true);
  assert.equal((await chat(token, { message: "yes" })).get("done").outcome, "second_confirmation");
  assert.equal(await orders(token), 0);
  assert.ok((await chat(token, { message: "yes" })).get("order"));
  assert.equal(await orders(token), 1);
});

test("chat needs a login, a short message, and is limited per user", async () => {
  process.env.CHAT_RATE_LIMIT = "2";
  const url = await start();
  process.env.CHAT_RATE_LIMIT = "100";
  const a = await shopper(url);
  const b = await shopper(url);
  assert.equal((await chat("nope", { message: "hi" }, "/chat", url)).status, 401);
  assert.equal((await chat(a, { message: "x".repeat(501) }, "/chat", url)).status, 400);
  assert.equal((await chat(a, { message: "hi" }, "/chat", url)).status, 200);
  assert.equal((await chat(a, { message: "hi" }, "/chat", url)).status, 429);
  assert.equal((await chat(b, { message: "hi" }, "/chat", url)).status, 200);
});

test("the model is not sent the confirmation id or the address", async () => {
  const token = await shopper();
  seen = [];
  // A search after the preview makes the model take another step, with the preview result in its messages.
  script = [[["add_to_cart", { dish_id: dishId, quantity: 1 }], ["preview_order", {}], ["search_dishes", {}]], "Done"];
  await chat(token, { message: "get me dinner" });
  assert.equal(seen.length, 2);
  assert.ok(!seen[1]!.includes("confirmation_id"));
  assert.ok(seen[1]!.includes("shown_to_user"));
});
