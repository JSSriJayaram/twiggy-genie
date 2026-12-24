// Restaurant search and menus. The REST routes and the MCP tools both call these.
// Restaurant descriptions are never selected, so they cannot reach the app or the AI.
import { z } from "zod";
import { CITY_CENTRES } from "../auth/schemas.js";
import { pool } from "../db/pool.js";
import { blockedReason, isOpen, travelMinutes, type Eater, type Point } from "./rules.js";

export const searchFilters = z.strictObject({
  query: z.string().trim().min(1).max(100).optional(),
  cuisine: z.string().trim().min(1).max(50).optional(),
  veg: z.boolean().optional(), // true = has veg dishes this user can eat
  max_price_band: z.number().int().min(1).max(4).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional(),
});

/** The user's diet, allergies (including the extra ones on the cart) and location. */
// Inside a transaction, pass its connection as db.
export async function loadEater(userId: string, db: Pick<typeof pool, "query"> = pool): Promise<Eater & Point & { city: string }> {
  const { rows } = await db.query(
    `select u.city, u.lat, u.lng, u.diet, u.allergens || coalesce(c.extra_allergens, '{}') as allergens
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
            d.name as dish_name, d.veg_type, d.jain_friendly, d.allergens, d.prep_minutes
     from restaurants r join dishes d on d.restaurant_id = r.id
     where r.city = $1
       and ($2::text is null or lower(r.cuisine) = lower($2))
       and ($3::int is null or r.price_band <= $3)
       and ($4::float8 is null or r.rating >= $4)`,
    [user.city, filters.cuisine ?? null, filters.max_price_band ?? null, filters.min_rating ?? null],
  );

  const q = filters.query?.toLowerCase();
  const found = new Map<string, { id: string; name: string; city: string; rating: number; eta_minutes: number; is_open: boolean }>();
  for (const row of rows) {
    if (blockedReason(row, user)) continue;
    if (filters.veg && row.veg_type !== "veg") continue;
    if (q && ![row.name, row.cuisine, row.dish_name].some((text: string) => text.toLowerCase().includes(q))) continue;
    // Delivery time of the quickest dish this user can eat.
    const eta = row.prep_minutes + travelMinutes(row, user);
    const known = found.get(row.id);
    if (known) known.eta_minutes = Math.min(known.eta_minutes, eta);
    else found.set(row.id, { id: row.id, name: row.name, city: row.city, rating: row.rating, eta_minutes: eta, is_open: isOpen(row, now) });
  }

  return [...found.values()]
    .filter((r) => !filters.max_eta_minutes || r.eta_minutes <= filters.max_eta_minutes)
    // Open first, then best rated, then quickest.
    .sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating || a.eta_minutes - b.eta_minutes);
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
  return { restaurant_id: restaurantId, is_open: isOpen(restaurant, now), dishes, hidden_count: hidden.length, hidden };
}
