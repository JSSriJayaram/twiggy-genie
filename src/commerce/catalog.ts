// Restaurant search and menus. The REST routes and the MCP tools both call these.
// Restaurant descriptions are never selected, so they cannot reach the app or the AI.
import { z } from "zod";
import { CITY_CENTRES } from "../auth/schemas.js";
import { pool } from "../db/pool.js";
import { viewFamily } from "./family.js";
import { isSweet, searchDishes } from "./search.js";
import { blockedReason, isOpen, travelMinutes, type Eater, type Point } from "./rules.js";

export const searchFilters = z.strictObject({
  query: z.string().trim().min(1).max(100).optional().describe("The user's own food words, for example spicy dinner, crispy paratha, sweets, quick snack, biryani, or a restaurant or cuisine name"),
  cuisine: z.string().trim().min(1).max(50).optional().describe("Exact cuisine, for example North Indian"),
  veg: z.boolean().optional().describe("true = only veg dishes"),
  max_price_band: z.number().int().min(1).max(4).optional().describe("Restaurant price level, 1 (cheap) to 4"),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
  max_price: z.number().int().positive().optional().describe("Highest price of one dish, in rupees"),
  min_spice_level: z.number().int().min(0).max(5).optional().describe("0 is mild, 5 is very spicy"),
  max_spice_level: z.number().int().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional().describe("Longest delivery time in minutes"),
});

const RESTAURANTS_PER_SEARCH = 8; // a long answer costs the AI time and money
const DISHES_PER_RESTAURANT = 5;
const baseName = (dish: string) => dish.replace(/ \(.*\)$/, "");

type FoundDish = { id: string; name: string; price: number; veg_type: string; spice_level: number; rating: number; eta_minutes: number };
type FoundRestaurant = { id: string; name: string; cuisine: string; city: string; rating: number; eta_minutes: number; is_open: boolean; dishes: FoundDish[] };

export type User = Eater & Point & {
  city: string;
  budget: number | null; // the saved default_budget, per order. null = none saved
  extra_allergens: string[]; // for this one order; already included in allergens
  eating: string[]; // who a group order is for; empty for an order just for the user
  premium: boolean;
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
  const eater: User = { ...user, ...(hasPoint ? {} : centre), eating: [], premium: false };

  // A group order: everyone chosen counts, and the user only if "me" is among them.
  const family = await viewFamily(userId, db);
  eater.premium = family.premium;
  const others = family.members.filter((m) => family.eaters?.includes(m.id));
  if (others.length) {
    const me = family.eaters!.includes("me");
    eater.diets = [...(me ? [user.diet] : []), ...others.map((m) => m.diet)];
    const own = me ? user.allergens : user.extra_allergens;
    eater.allergens = [...new Set([...own, ...others.flatMap((m) => m.allergens)])];
    eater.eating = [...(me ? ["me"] : []), ...others.map((m) => m.name)];
  }
  return eater;
}

export async function searchRestaurants(userId: string, filters: z.infer<typeof searchFilters>, now = new Date(), meatOnly = false) {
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
  const search = searchDishes(rows, filters.query ?? "");
  // The website's Non-veg switch. Something with no non-veg form, such as sweets, is still shown.
  const meat = meatOnly ? search.rows.filter((row) => row.veg_type !== "veg") : [];
  for (const row of meat.length ? meat : search.rows) {
    if (blockedReason(row, user)) continue;
    if (filters.veg && row.veg_type !== "veg") continue;
    if (filters.max_price !== undefined && row.price > filters.max_price) continue;
    if (filters.min_spice_level !== undefined && row.spice_level < filters.min_spice_level) continue;
    // Someone asking for heat does not mean a dessert, though the data gives some of them a chilli.
    if (filters.min_spice_level && isSweet(row.dish_name)) continue;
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
  // "quick" and "cheap" change what best means; otherwise it is the rating.
  const first = (a: FoundDish, b: FoundDish) =>
    (search.quick ? a.eta_minutes - b.eta_minutes : 0) || (search.cheap ? a.price - b.price : 0) || b.rating - a.rating || a.price - b.price || a.id.localeCompare(b.id);
  for (const restaurant of found.values()) {
    // One size of each dish: Regular, Large and Combo of the same thing are not three choices.
    const seen = new Set<string>();
    restaurant.dishes = restaurant.dishes
      .sort(first)
      .filter((d) => !seen.has(baseName(d.name)) && seen.add(baseName(d.name)))
      .slice(0, DISHES_PER_RESTAURANT);
  }

  // Open first. Then the quickest or cheapest if asked for, else the best rated and quickest.
  const restaurants = [...found.values()].sort(
    (a, b) =>
      Number(b.is_open) - Number(a.is_open) ||
      (search.quick || search.cheap ? first(a.dishes[0]!, b.dishes[0]!) : 0) ||
      b.rating - a.rating ||
      a.eta_minutes - b.eta_minutes,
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
