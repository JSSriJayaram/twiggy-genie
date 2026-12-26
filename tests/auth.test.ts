// Needs DATABASE_URL and a seeded schema. Creates its own users and deletes them at the end.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { evalTokenBody } from "../src/auth/schemas.js";
import { createApp } from "../src/app.js";
import { hashToken } from "../src/auth/token.js";
import { pool } from "../src/db/pool.js";

// The tests use their own throwaway secret.
process.env.TOKEN_SECRET = randomBytes(32).toString("hex");

const emails = {
  asha: `asha-${randomUUID()}@test.invalid`,
  ravi: `ravi-${randomUUID()}@test.invalid`,
};
const tokens: string[] = []; // every token the tests receive, used for cleanup
const servers: Server[] = [];

// Each call gives a new app, so rate limit counts start at zero.
async function start(evalRoutes = true) {
  process.env.ENABLE_EVAL_ROUTES = String(evalRoutes);
  const server = createApp().listen(0);
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

let base: string;

async function call(method: string, path: string, { token, body, url = base }: { token?: string; body?: unknown; url?: string } = {}) {
  const res = await fetch(url + path, {
    method,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const data = (await res.json()) as any;
  if (data.token) tokens.push(data.token);
  return { status: res.status, data };
}

const signupBody = (email: string, name: string) => ({
  email,
  password: "test-password-1",
  name,
  city: "Chennai",
  address_text: `${name}'s house`,
  lat: 13.08,
  lng: 80.27,
  diet: "veg",
  allergens: ["peanut"],
  default_budget: 500,
});

let asha: string;
let ravi: string;

before(async () => {
  base = await start();
  asha = (await call("POST", "/api/auth/signup", { body: signupBody(emails.asha, "Asha") })).data.token;
  ravi = (await call("POST", "/api/auth/signup", { body: signupBody(emails.ravi, "Ravi") })).data.token;
});

after(async () => {
  const { rows } = await pool.query("select distinct user_id from tokens where token_hash = any($1)", [tokens.map(hashToken)]);
  const ids = rows.map((row) => row.user_id);
  await pool.query("delete from tokens where user_id = any($1)", [ids]);
  await pool.query("delete from users where id = any($1)", [ids]);
  await pool.end();
  for (const server of servers) server.close();
});

test("signup gives a token that opens the profile, without the password hash", async () => {
  const me = await call("GET", "/api/me", { token: asha });
  assert.equal(me.status, 200);
  assert.equal(me.data.email, emails.asha);
  assert.deepEqual(me.data.allergens, ["peanut"]);
  assert.equal("password_hash" in me.data, false);
});

test("the database holds hashes, not the password or the token", async () => {
  const { rows } = await pool.query(
    "select u.password_hash, t.token_hash from users u join tokens t on t.user_id = u.id where u.email = $1",
    [emails.asha],
  );
  assert.ok(!rows[0].password_hash.includes("test-password-1"));
  assert.notEqual(rows[0].token_hash, asha);
});

test("login works, and a wrong password looks the same as an unknown email", async () => {
  const good = await call("POST", "/api/auth/login", { body: { email: emails.asha.toUpperCase(), password: "test-password-1" } });
  assert.equal(good.status, 200);
  assert.equal((await call("GET", "/api/me", { token: good.data.token })).data.name, "Asha");

  const wrong = await call("POST", "/api/auth/login", { body: { email: emails.asha, password: "wrong-password" } });
  const unknown = await call("POST", "/api/auth/login", { body: { email: "nobody@test.invalid", password: "wrong-password" } });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong, unknown);
});

test("one user cannot read or change another user's data", async () => {
  const { data: raviProfile } = await call("GET", "/api/me", { token: ravi });

  // Naming Ravi's id in the URL changes nothing: Asha's token still returns Asha.
  const read = await call("GET", `/api/me?user_id=${raviProfile.id}`, { token: asha });
  assert.equal(read.data.name, "Asha");

  // Naming it in the body is refused.
  for (const key of ["id", "user_id"]) {
    const write = await call("PUT", "/api/me", { token: asha, body: { [key]: raviProfile.id, name: "Hacked" } });
    assert.equal(write.status, 400);
  }
  assert.deepEqual((await call("GET", "/api/me", { token: ravi })).data, raviProfile);
});

test("a user can update their own profile", async () => {
  const update = await call("PUT", "/api/me", { token: ravi, body: { diet: "jain", allergens: [], default_budget: 900 } });
  assert.equal(update.status, 200);
  assert.equal(update.data.diet, "jain");
  assert.equal(update.data.default_budget, 900);
  assert.equal(update.data.name, "Ravi");
  assert.equal((await call("GET", "/api/me", { token: asha })).data.diet, "veg");
});

test("missing, made-up, expired and revoked tokens are rejected", async () => {
  const login = async () =>
    (await call("POST", "/api/auth/login", { body: { email: emails.ravi, password: "test-password-1" } })).data.token;
  const expired = await login();
  const revoked = await login();
  await pool.query("update tokens set expires_at = now() - interval '1 minute' where token_hash = $1", [hashToken(expired)]);
  await pool.query("update tokens set revoked_at = now() where token_hash = $1", [hashToken(revoked)]);

  for (const token of [undefined, "made-up-token", expired, revoked]) {
    for (const method of ["GET", "PUT"]) {
      const res = await call(method, "/api/me", { token, body: method === "PUT" ? { name: "x" } : undefined });
      assert.equal(res.status, 401);
      assert.equal(res.data.error.code, "UNAUTHENTICATED");
    }
  }
});

test("bad input is rejected", async () => {
  const url = await start();
  const cases = [
    { ...signupBody("not-an-email", "X") },
    { ...signupBody("x@test.invalid", "X"), password: "short" },
    { ...signupBody("x@test.invalid", "X"), allergens: ["peanuts"] },
    { ...signupBody("x@test.invalid", "X"), city: "Goa" },
    "{ broken json",
  ];
  for (const body of cases) {
    const res = await call("POST", "/api/auth/signup", { body, url });
    assert.equal(res.status, 400);
    assert.equal(res.data.error.code, "VALIDATION_FAILED");
  }
  const again = await call("POST", "/api/auth/signup", { body: signupBody(emails.asha.toUpperCase(), "Copy"), url });
  assert.equal(again.status, 409);
});

test("the eval route creates a fresh user with the given profile", async () => {
  const body = { diet: "eggetarian", allergens: ["dairy"], city: "Pune", budget: 300 };
  const first = await call("POST", "/api/eval/token", { body });
  const second = await call("POST", "/api/eval/token", { body });
  assert.equal(first.status, 201);

  const a = (await call("GET", "/api/me", { token: first.data.token })).data;
  const b = (await call("GET", "/api/me", { token: second.data.token })).data;
  assert.notEqual(a.id, b.id);
  assert.deepEqual(
    [a.diet, a.allergens, a.city, a.default_budget, a.lat, a.lng],
    ["eggetarian", ["dairy"], "Pune", 300, 18.5204, 73.8567],
  );
});

test("the eval route does not exist when it is switched off", async () => {
  const url = await start(false);
  const res = await call("POST", "/api/eval/token", { body: { diet: "veg", city: "Pune" }, url });
  assert.equal(res.status, 404);
});

test("login and signup are rate limited", async () => {
  const url = await start();
  for (const path of ["/api/auth/login", "/api/auth/signup"]) {
    for (let i = 0; i < 10; i++) assert.equal((await call("POST", path, { body: {}, url })).status, 400);
    const blocked = await call("POST", path, { body: {}, url });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.data.error.code, "RATE_LIMITED");
  }
});

test("the eval route is rate limited", async () => {
  const url = await start();
  for (let i = 0; i < 60; i++) await call("POST", "/api/eval/token", { body: {}, url });
  assert.equal((await call("POST", "/api/eval/token", { body: {}, url })).status, 429);
});

test("the eval token body accepts any letter case and plural allergen names", () => {
  const body = evalTokenBody.parse({ diet: "Veg", city: "bengaluru", allergens: ["Peanuts", "tree nut", "DAIRY"] });
  assert.deepEqual([body.diet, body.city, body.allergens], ["veg", "Bengaluru", ["peanut", "tree_nut", "dairy"]]);
  assert.equal(evalTokenBody.safeParse({ diet: "veg", city: "Kochi" }).success, false);
  assert.equal(evalTokenBody.safeParse({ diet: "veg", city: "Pune", allergens: ["fish"] }).success, false);
});
