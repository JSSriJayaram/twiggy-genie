// Creates missing tables, then loads restaurants and dishes. Safe to run again.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { z } from "zod";

const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.string()), // the database rejects names outside its list
  price: z.number().int(),
  prep_minutes: z.number().int(),
  rating: z.number(),
});

const dir = process.env.DATASET_DIR ?? "./data/raw/twiggy_genie_v1";
const load = async (file: string) => JSON.parse(await readFile(join(dir, file), "utf8"));

// Insert all rows in one query; a row with a known id is updated instead.
function upsert(table: string, rows: object[]) {
  const columns = Object.keys(rows[0]!);
  const list = columns.join(", ");
  const updates = columns.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`);
  return {
    text: `insert into ${table} (${list})
           select ${list} from jsonb_populate_recordset(null::${table}, $1::jsonb)
           on conflict (id) do update set ${updates.join(", ")}`,
    values: [JSON.stringify(rows)],
  };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

  const restaurants = z
    .array(restaurant)
    .parse(await load("restaurants.json"))
    .map(({ open_hours, ...r }) => {
      const [opens_at, closes_at] = open_hours.split("-");
      return { ...r, opens_at, closes_at };
    });
  const dishes = z.array(dish).parse(await load("dishes.json"));
  const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");

  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("begin"); // all or nothing
    await client.query(schema);
    await client.query(upsert("restaurants", restaurants));
    await client.query(upsert("dishes", dishes));
    await client.query("commit");
    console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes`);
  } finally {
    await client.end(); // an uncommitted transaction is rolled back here
  }
}

// Print the message only: the full error object can contain the connection string.
main().catch((error: Error) => {
  console.error("Seed failed:", error.message);
  process.exitCode = 1;
});
