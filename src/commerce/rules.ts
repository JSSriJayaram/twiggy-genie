// Safety rules and delivery time. Search, menu, cart and orders must all use these.

// diets: set for a group order. A dish must then suit every one of them.
export type Eater = { diet: string; diets?: string[]; allergens: string[] };
export type DishLabels = { veg_type: string; jain_friendly: boolean; allergens: string[] };
export type Hours = { is_open: boolean; opens_at: string; closes_at: string };
export type Point = { lat: number; lng: number };

/** Why this user must not get this dish, or null if it is allowed. */
export function blockedReason(dish: DishLabels, eater: Eater): "ALLERGEN_CONFLICT" | "DIET_CONFLICT" | null {
  if (dish.allergens.some((a) => eater.allergens.includes(a))) return "ALLERGEN_CONFLICT";
  const suits = (diet: string) =>
    diet === "nonveg" ||
    (diet === "veg" && dish.veg_type === "veg") ||
    (diet === "eggetarian" && dish.veg_type !== "nonveg") ||
    (diet === "jain" && dish.jain_friendly);
  const allowed = (eater.diets ?? [eater.diet]).every(suits);
  return allowed ? null : "DIET_CONFLICT"; // an unknown diet allows nothing
}

/** The user may go over their saved budget, but only after approving the order twice. */
export function isOverBudget(total: number, budget: number | null): boolean {
  return budget !== null && total > budget;
}

/** Open = the restaurant says so AND the India time is inside its hours. */
export function isOpen(r: Hours, now = new Date()): boolean {
  if (!r.is_open) return false;
  if (process.env.CHECK_OPENING_HOURS === "false") return true; // tests only
  // India is UTC+5:30 all year.
  const time = new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 19);
  return r.opens_at < r.closes_at
    ? time >= r.opens_at && time < r.closes_at
    : time >= r.opens_at || time < r.closes_at; // closes after midnight
}

/** The first reason this dish cannot be ordered right now, or null. */
export function dishProblem(dish: DishLabels & Hours & { city: string }, eater: Eater & { city: string }, now = new Date()) {
  return (
    blockedReason(dish, eater) ??
    (dish.city !== eater.city ? "CITY_MISMATCH" : !isOpen(dish, now) ? "RESTAURANT_CLOSED" : null)
  );
}

/** Straight-line travel at an assumed 20 km/h, which is 3 minutes per km. */
export function travelMinutes(from: Point, to: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((to.lat - from.lat) * rad) / 2) ** 2 +
    Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(((to.lng - from.lng) * rad) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(h));
  return Math.ceil(km * 3);
}
