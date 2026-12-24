// The cart. The REST routes and the MCP tools both call these.
// Every change runs in one transaction with the cart row locked, and raises the cart version.
import type pg from "pg";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { loadEater } from "./catalog.js";
import { blockedReason, isOpen } from "./rules.js";

export const MAX_QUANTITY = 100; // per dish
export const quantitySchema = z.number().int().min(1).max(MAX_QUANTITY);
export const addItemSchema = z.strictObject({ dish_id: z.string().max(10), quantity: quantitySchema });
export const setQuantitySchema = z.strictObject({ quantity: quantitySchema });

const ERRORS = {
  NOT_FOUND: [404, "No such dish"],
  ALLERGEN_CONFLICT: [409, "This dish contains one of your allergens"],
  DIET_CONFLICT: [409, "This dish does not fit your diet"],
  RESTAURANT_CLOSED: [409, "This restaurant is closed"],
  CITY_MISMATCH: [409, "This restaurant is in a different city"],
  CART_MIXED_RESTAURANTS: [409, "Your cart has dishes from another restaurant. Clear it first"],
  VALIDATION_FAILED: [400, `At most ${MAX_QUANTITY} of one dish`],
} as const;

export class CartError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof ERRORS) {
    super(ERRORS[code][1]);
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
  return {
    restaurant_id: (rows[0]?.restaurant_id ?? null) as string | null,
    restaurant_name: (rows[0]?.restaurant_name ?? null) as string | null,
    version: (rows[0]?.version ?? 0) as number,
    items,
    total: items.reduce((sum, item) => sum + item.line_total, 0),
  };
}

type Cart = { id: string; restaurant_id: string | null };

// Locks this user's cart, runs the change, and raises the version if something changed.
async function changeCart(userId: string, change: (db: pg.PoolClient, cart: Cart) => Promise<boolean>) {
  const db = await pool.connect();
  try {
    await db.query("begin");
    // Creates the cart if needed. "do update" also locks an existing row until commit.
    const { rows } = await db.query(
      `insert into carts (user_id) values ($1)
       on conflict (user_id) do update set user_id = excluded.user_id
       returning id, restaurant_id`,
      [userId],
    );
    const cart: Cart = rows[0];
    if (await change(db, cart)) {
      // An empty cart belongs to no restaurant.
      await db.query(
        `update carts set version = version + 1, updated_at = now(),
           restaurant_id = (select d.restaurant_id from cart_items i join dishes d on d.id = i.dish_id
                            where i.cart_id = carts.id limit 1)
         where id = $1`,
        [cart.id],
      );
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    db.release();
  }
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
  const eater = await loadEater(userId, db);
  const blocked = blockedReason(dish, eater);
  if (blocked) throw new CartError(blocked);
  if (dish.city !== eater.city) throw new CartError("CITY_MISMATCH");
  if (!isOpen(dish, now)) throw new CartError("RESTAURANT_CLOSED");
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
    if (!result.rowCount) throw new CartError("VALIDATION_FAILED");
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
