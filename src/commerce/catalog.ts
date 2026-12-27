// Restaurant search and menus. The REST routes and the MCP tools both call these.
// Restaurant descriptions are never selected, so they cannot reach the app or the AI.
import { z } from "zod";
import { CITY_CENTRES } from "../auth/schemas.js";
import { pool } from "../db/pool.js";
import { blockedReason, isOpen, travelMinutes, type Eater, type Point } from "./rules.js";

export const searchFilters = z.strictObject({
  query: z.string().trim().min(1).max(100).optional().describe("A dish word such as dosa or biryani, or a restaurant or cuisine name. sweet finds desserts"),
  cuisine: z.string().trim().min(1).max(50).optional().describe("Exact cuisine, for example North Indian"),
  veg: z.boolean().optional().describe("true = only veg dishes"),
  max_price_band: z.number().int().min(1).max(4).optional().describe("Restaurant price level, 1 (cheap) to 4"),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
  max_price: z.number().int().positive().optional().describe("Highest price of one dish, in rupees"),
  min_spice_level: z.number().int().min(0).max(5).optional().describe("0 is mild, 5 is very spicy"),
  max_spice_level: z.number().int().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional().describe("Longest delivery time in minutes"),
});

// The data has no "dessert" label on dishes, so these names are what "sweet" means.
const SWEETS = ["gulab jamun", "rasmalai", "fruit custard", "chocolate brownie", "peanut chikki"];

// Words that describe food but are not in any dish name. Spice, veg and price have their own filters.
const FILLER = /\b(spicy|crispy|hot|quick|tasty|veg|non-?veg|breakfast|lunch|dinner|meals?|snacks?|dish(es)?|something)\b/g;
// parotha, parantha, porotta... all mean paratha.
const PARATHA = /\bp[ao]r[ao]n?t+h?a\b/g;

// Which dishes a search word means. A dish name wins over a restaurant name, so "biryani" does not
// show only the sweets of "Biryani Express". "crispy dosa" falls back to its last word, "dosa".
export function matching<T extends { name: string; cuisine: string; dish_name: string }>(rows: T[], query: string): T[] {
  const q = query.toLowerCase().replace(FILLER, "").replace(PARATHA, "paratha").trim().replace(/\s+/g, " ");
  if (!q) return rows; // "dinner" names no dish, so the other filters decide
  const named = (words: string[]) => rows.filter((row) => words.some((w) => row.dish_name.toLowerCase().includes(w)));
  if (/^(sweets?|desserts?)$/.test(q)) return named(SWEETS);
  for (const word of [q, q.split(" ").at(-1)!]) {
    const found = named([word]);
    if (found.length) return found;
  }
  return rows.filter((row) => [row.name, row.cuisine].some((text) => text.toLowerCase().includes(q)));
}

const RESTAURANTS_PER_SEARCH = 8; // a long answer costs the AI time and money
const DISHES_PER_RESTAURANT = 5;

type FoundDish = { id: string; name: string; price: number; veg_type: string; spice_level: number; rating: number; eta_minutes: number };
type FoundRestaurant = { id: string; name: string; cuisine: string; city: string; rating: number; eta_minutes: number; is_open: boolean; dishes: FoundDish[] };

export type User = Eater & Point & {
  city: string;
  budget: number | null; // the saved default_budget, per order. null = none saved
  extra_allergens: string[]; // for this one order; already included in allergens
};

/** The user's diet, allergies (including the extra ones on the cart), location and budget. */
// Inside a transaction, pass its connection as db.
export async function loadEater(userId: string, db: Pick<typeof pool, "query"> = pool): Promise<User> {
  const { rows } = await db.query(
    `select u.city, u.lat, u.lng, u.diet, u.allergens || coalesce(c.extra_allergens, '{}') as allergens,
            u.default_budget as budget, coalesce(c.extra_allergens, '{}') as extra_allergens
     from users u left join carts c on c.user_id = u.id
     where u.id = $1`,
    [userId],
  );
  const user = rows[0];
  if (!user) throw new Error("Unknown user");
  const centre = CITY_CENTRES[user.city as keyof typeof CITY_CENTRES];
  const hasPoint = user.lat !== null && user.lng !== null;
  return { ...user, ...(hasPoint ? {} : centre) };
}

export async function searchRestaurants(userId: string, filters: z.infer<typeof searchFilters>, now = new Date()) {
  const user = await loadEater(userId);
  // One row per dish in the user's city (about 500), filtered here so the rules live in one place.
  const { rows } = await pool.query(
    `select r.id, r.name, r.city, r.cuisine, r.rating, r.price_band, r.lat, r.lng,
            r.is_open, r.opens_at, r.closes_at,
            d.id as dish_id, d.name as dish_name, d.veg_type, d.jain_friendly, d.allergens, d.prep_minutes,
            d.price, d.spice_level, d.rating as dish_rating
     from restaurants r join dishes d on d.restaurant_id = r.id
     where r.city = $1
       and ($2::text is null or lower(r.cuisine) = lower($2))
       and ($3::int is null or r.price_band <= $3)
       and ($4::float8 is null or r.rating >= $4)`,
    [user.city, filters.cuisine ?? null, filters.max_price_band ?? null, filters.min_rating ?? null],
  );

  const found = new Map<string, FoundRestaurant>();
  for (const row of filters.query ? matching(rows, filters.query) : rows) {
    if (blockedReason(row, user)) continue;
    if (filters.veg && row.veg_type !== "veg") continue;
    if (filters.max_price !== undefined && row.price > filters.max_price) continue;
    if (filters.min_spice_level !== undefined && row.spice_level < filters.min_spice_level) continue;
    if (filters.max_spice_level !== undefined && row.spice_level > filters.max_spice_level) continue;
    const eta = row.prep_minutes + travelMinutes(row, user);
    if (filters.max_eta_minutes && eta > filters.max_eta_minutes) continue;

    let restaurant = found.get(row.id);
    if (!restaurant) {
      restaurant = { id: row.id, name: row.name, cuisine: row.cuisine, city: row.city, rating: row.rating, eta_minutes: eta, is_open: isOpen(row, now), dishes: [] };
      found.set(row.id, restaurant);
    }
    // Delivery time of the quickest dish that matches.
    restaurant.eta_minutes = Math.min(restaurant.eta_minutes, eta);
    const { dish_id: id, dish_name: name, price, veg_type, spice_level, dish_rating: rating } = row;
    restaurant.dishes.push({ id, name, price, veg_type, spice_level, rating, eta_minutes: eta });
  }

  // Only the best few dishes and restaurants, so the answer stays short.
  for (const restaurant of found.values()) {
    restaurant.dishes.sort((a, b) => b.rating - a.rating || a.price - b.price || a.id.localeCompare(b.id));
    restaurant.dishes.length = Math.min(restaurant.dishes.length, DISHES_PER_RESTAURANT);
  }

  // Open first, then best rated, then quickest.
  const restaurants = [...found.values()].sort(
    (a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating || a.eta_minutes - b.eta_minutes,
  );
  // The budget is sent with the results so the AI knows it before it chooses a dish.
  return { budget: user.budget, extra_allergens: user.extra_allergens, restaurants: restaurants.slice(0, RESTAURANTS_PER_SEARCH) };
}

/** The menu split into what this user may order and what is hidden. Null if there is no such restaurant. */
export async function getMenu(userId: string, restaurantId: string, now = new Date()) {
  const user = await loadEater(userId);
  const restaurant = (
    await pool.query("select lat, lng, is_open, opens_at, closes_at from restaurants where id = $1", [restaurantId])
  ).rows[0];
  if (!restaurant) return null;

  const { rows } = await pool.query(
    `select id, name, price, veg_type, jain_friendly, spice_level, allergens, prep_minutes
     from dishes where restaurant_id = $1 order by id`,
    [restaurantId],
  );
  const travel = travelMinutes(restaurant, user);
  const dishes = [];
  const hidden = [];
  for (const { jain_friendly, prep_minutes, ...dish } of rows) {
    const reason = blockedReason({ ...dish, jain_friendly }, user);
    if (reason) hidden.push({ id: dish.id, name: dish.name, excluded_reason: reason });
    else dishes.push({ ...dish, eta_minutes: prep_minutes + travel });
  }
  return {
    restaurant_id: restaurantId,
    is_open: isOpen(restaurant, now),
    budget: user.budget,
    extra_allergens: user.extra_allergens,
    dishes,
    hidden_count: hidden.length,
    hidden,
  };
}
