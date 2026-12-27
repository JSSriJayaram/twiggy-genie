// The cart. The REST routes and the MCP tools both call these.
// Every change runs in one transaction with the cart row locked, and raises the cart version.
import type pg from "pg";
import { z } from "zod";
import { ALLERGENS } from "../auth/schemas.js";
import { pool, transaction } from "../db/pool.js";
import { loadEater } from "./catalog.js";
import { couponOn } from "./offers.js";
import { blockedReason, dishProblem, isOverBudget } from "./rules.js";

export const MAX_QUANTITY = 100; // per dish
export const quantitySchema = z.number().int().min(1).max(MAX_QUANTITY);
export const addItemSchema = z.strictObject({ dish_id: z.string().max(10), quantity: quantitySchema });
export const setQuantitySchema = z.strictObject({ quantity: quantitySchema });
export const extraAllergySchema = z.strictObject({ allergens: z.array(z.enum(ALLERGENS)).min(1).max(ALLERGENS.length) });

const ERRORS = {
  NOT_FOUND: [404, "No such dish"],
  CONFIRMATION_INVALID: [409, "This confirmation cannot be used. Preview the order again"],
  CONFIRMATION_EXPIRED: [409, "This confirmation has expired. Preview the order again"],
  SECOND_CONFIRMATION_REQUIRED: [409, "This total is high or over the budget. Ask the user again, then send second_confirmation: true"],
  INVALID_STATUS_TRANSITION: [409, "The order cannot change to that status"],
  ALLERGEN_CONFLICT: [409, "This dish contains one of your allergens"],
  DIET_CONFLICT: [409, "This dish does not fit your diet"],
  RESTAURANT_CLOSED: [409, "This restaurant is closed"],
  CITY_MISMATCH: [409, "This restaurant is in a different city"],
  CART_MIXED_RESTAURANTS: [409, "Your cart has dishes from another restaurant. Clear it first"],
  VALIDATION_FAILED: [400, "The request is not valid"],
} as const;

export class CartError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof ERRORS, message: string = ERRORS[code][1]) {
    super(message);
    this.status = ERRORS[code][0];
  }
}

/** The cart with today's prices. blocked_reason is set if a profile change made a dish unsafe. */
export async function viewCart(userId: string) {
  const eater = await loadEater(userId);
  // One query, so the version and the items always belong together.
  const { rows } = await pool.query(
    `select c.version, c.restaurant_id, r.name as restaurant_name, i.dish_id, i.quantity,
            d.name, d.price, d.veg_type, d.jain_friendly, d.allergens
     from carts c
     left join restaurants r on r.id = c.restaurant_id
     left join cart_items i on i.cart_id = c.id
     left join dishes d on d.id = i.dish_id
     where c.user_id = $1
     order by i.dish_id`,
    [userId],
  );
  const items = rows
    .filter((row) => row.dish_id)
    .map((row) => ({
      dish_id: row.dish_id as string,
      name: row.name as string,
      quantity: row.quantity as number,
      unit_price: row.price as number,
      line_total: (row.price * row.quantity) as number,
      blocked_reason: blockedReason(row, eater),
    }));
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  const coupon = couponOn(userId, subtotal, eater.eating.length);
  const total = subtotal - coupon.discount;
  return {
    restaurant_id: (rows[0]?.restaurant_id ?? null) as string | null,
    restaurant_name: (rows[0]?.restaurant_name ?? null) as string | null,
    version: (rows[0]?.version ?? 0) as number,
    items,
    total,
    ...coupon,
    budget: eater.budget,
    over_budget: isOverBudget(total, eater.budget),
    extra_allergens: eater.extra_allergens,
  };
}

type Cart = { id: string; restaurant_id: string | null; version: number };

/** Creates the user's cart if needed and locks it until the transaction ends. */
export async function lockCart(db: pg.PoolClient, userId: string): Promise<Cart> {
  // "do update" is what locks a row that already exists.
  const { rows } = await db.query(
    `insert into carts (user_id) values ($1)
     on conflict (user_id) do update set user_id = excluded.user_id
     returning id, restaurant_id, version`,
    [userId],
  );
  return rows[0];
}

// Runs a change on the locked cart and raises the version if something changed.
async function changeCart(userId: string, change: (db: pg.PoolClient, cart: Cart) => Promise<boolean>) {
  await transaction(async (db) => {
    const cart = await lockCart(db, userId);
    if (!(await change(db, cart))) return;
    // An empty cart belongs to no restaurant.
    await db.query(
      `update carts set version = version + 1, updated_at = now(),
         restaurant_id = (select d.restaurant_id from cart_items i join dishes d on d.id = i.dish_id
                          where i.cart_id = carts.id limit 1)
       where id = $1`,
      [cart.id],
    );
  });
  return viewCart(userId);
}

// Every safety rule for putting a dish in the cart.
async function checkDish(db: pg.PoolClient, userId: string, cart: Cart, dishId: string, now: Date) {
  const { rows } = await db.query(
    `select d.restaurant_id, d.veg_type, d.jain_friendly, d.allergens,
            r.city, r.is_open, r.opens_at, r.closes_at
     from dishes d join restaurants r on r.id = d.restaurant_id
     where d.id = $1`,
    [dishId],
  );
  const dish = rows[0];
  if (!dish) throw new CartError("NOT_FOUND");
  const problem = dishProblem(dish, await loadEater(userId, db), now);
  if (problem) throw new CartError(problem);
  if (cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id) throw new CartError("CART_MIXED_RESTAURANTS");
}

export function addItem(userId: string, dishId: string, quantity: number, now = new Date()) {
  return changeCart(userId, async (db, cart) => {
    await checkDish(db, userId, cart, dishId, now);
    // Adding a dish that is already there increases its quantity, up to the limit.
    const result = await db.query(
      `insert into cart_items (cart_id, dish_id, quantity) values ($1, $2, $3)
       on conflict (cart_id, dish_id) do update set quantity = cart_items.quantity + excluded.quantity
       where cart_items.quantity + excluded.quantity <= $4`,
      [cart.id, dishId, quantity, MAX_QUANTITY],
    );
    if (!result.rowCount) throw new CartError("VALIDATION_FAILED", `At most ${MAX_QUANTITY} of one dish`);
    return true;
  });
}

export function setQuantity(userId: string, dishId: string, quantity: number, now = new Date()) {
  return changeCart(userId, async (db, cart) => {
    await checkDish(db, userId, cart, dishId, now);
    const result = await db.query("update cart_items set quantity = $3 where cart_id = $1 and dish_id = $2", [
      cart.id,
      dishId,
      quantity,
    ]);
    if (!result.rowCount) throw new CartError("NOT_FOUND");
    return true;
  });
}

// Extra allergies for this one order. It only adds: there is no way to take one away here, and the
// saved allergies are stored elsewhere. Placing an order empties the list.
// Dishes already in the cart that now clash get a blocked_reason, and preview and place refuse them.
export function addExtraAllergens(userId: string, allergens: string[]) {
  return changeCart(userId, async (db, cart) => {
    const result = await db.query(
      `update carts set extra_allergens = array(select distinct unnest(extra_allergens || $2::text[]) order by 1)
       where id = $1 and not extra_allergens @> $2::text[]`,
      [cart.id, allergens],
    );
    return result.rowCount! > 0; // nothing new: keep the version, so a preview stays valid
  });
}

// Removing is always allowed, even if the restaurant has closed.
export function removeItem(userId: string, dishId: string) {
  return changeCart(userId, async (db, cart) => {
    const result = await db.query("delete from cart_items where cart_id = $1 and dish_id = $2", [cart.id, dishId]);
    if (!result.rowCount) throw new CartError("NOT_FOUND");
    return true;
  });
}

export function clearCart(userId: string) {
  return changeCart(userId, async (db, cart) => {
    const result = await db.query("delete from cart_items where cart_id = $1", [cart.id]);
    return result.rowCount! > 0; // clearing an empty cart changes nothing
  });
}
