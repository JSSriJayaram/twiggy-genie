// Run `npm run seed` first. Uses the database in DATABASE_URL and changes nothing.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
before(() => client.connect());
after(() => client.end());

const count = async (where: string) =>
  (await client.query(`select count(*)::int as n from ${where}`)).rows[0].n;

test("all restaurants and dishes are loaded with their ids", async () => {
  assert.equal(await count("restaurants"), 120);
  assert.equal(await count("dishes"), 3000);
  assert.equal(await count("restaurants where id between 'R001' and 'R120'"), 120);
  assert.equal(await count("dishes where id between 'D0001' and 'D3000'"), 3000);
  assert.equal(await count("dishes where id = 'D0001' and restaurant_id = 'R001'"), 1);
});

test("closed, late-night and allergen data survived the load", async () => {
  assert.equal(await count("restaurants where not is_open"), 9);
  assert.equal(await count("restaurants where closes_at < opens_at"), 12);
  assert.equal(await count("dishes where allergens = '{}'"), 875);
  assert.equal(await count("dishes where 'peanut' = any(allergens)"), 372);
});

test("the database rejects an unknown allergen", async () => {
  await client.query("begin");
  try {
    await assert.rejects(
      client.query("update dishes set allergens = '{peanuts}' where id = 'D0001'"),
      { code: "23514" }, // check constraint violation
    );
  } finally {
    await client.query("rollback");
  }
});
