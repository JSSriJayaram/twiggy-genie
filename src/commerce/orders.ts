// Preview, place, track and cancel orders. The REST routes and the MCP tools both call these.
// An order exists only through a confirmation this server created, and everything is re-checked first.
import type pg from "pg";
import { z } from "zod";
import { pool, transaction } from "../db/pool.js";
import { CartError, lockCart } from "./cart.js";
import { loadEater } from "./catalog.js";
import { clearEaters } from "./family.js";
import { couponOn, endGame } from "./offers.js";
import { dishProblem, isOverBudget, travelMinutes } from "./rules.js";

export const placeOrderSchema = z.strictObject({
  confirmation_id: z.string().max(64),
  second_confirmation: z.boolean().optional(),
});

const ttlMinutes = () => Number(process.env.CONFIRMATION_TTL_MINUTES) || 10;
const highValue = () => Number(process.env.HIGH_VALUE_THRESHOLD) || 2000;
// Which bills must be approved twice: a high total, or one over the user's saved budget.
const needsSecondYes = (total: number, budget: number | null) => total > highValue() || isOverBudget(total, budget);
const isUuid = (id: string) => z.uuid().safeParse(id).success;

type Line = { dish_id: string; name: string; quantity: number; unit_price: number };

// The cart's dishes at today's prices, after every safety rule. Throws on the first problem.
async function checkedCart(db: pg.PoolClient, userId: string, cartId: string, now: Date) {
  const { rows } = await db.query(
    `select i.dish_id, i.quantity, d.name, d.price, d.prep_minutes, d.veg_type, d.jain_friendly, d.allergens,
            r.id as restaurant_id, r.city, r.lat, r.lng, r.is_open, r.opens_at, r.closes_at
     from cart_items i join dishes d on d.id = i.dish_id join restaurants r on r.id = d.restaurant_id
     where i.cart_id = $1 order by i.dish_id`,
    [cartId],
  );
  if (!rows.length) throw new CartError("VALIDATION_FAILED", "Your cart is empty");
  const eater = await loadEater(userId, db);
  for (const row of rows) {
    const problem = dishProblem(row, eater, now);
    if (problem) throw new CartError(problem);
  }
  const items: Line[] = rows.map((r) => ({ dish_id: r.dish_id, name: r.name, quantity: r.quantity, unit_price: r.price }));
  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const coupon = couponOn(userId, subtotal, eater.eating.length);
  return {
    ...coupon,
    restaurantId: rows[0].restaurant_id as string,
    budget: eater.budget,
    extraAllergens: eater.extra_allergens,
    items,
    total: subtotal - coupon.discount,
    // The slowest dish decides when the food leaves the kitchen.
    etaMinutes: Math.max(...rows.map((r) => r.prep_minutes)) + travelMinutes(rows[0], eater),
  };
}

export function previewOrder(userId: string, now = new Date()) {
  return transaction(async (db) => {
    const cart = await lockCart(db, userId);
    const { restaurantId, items, total, etaMinutes, budget, extraAllergens, coupon, discount } = await checkedCart(db, userId, cart.id, now);
    const address = (await db.query("select address_text from users where id = $1", [userId])).rows[0].address_text;
    if (!address) throw new CartError("VALIDATION_FAILED", "Add a delivery address to your profile first");

    const expiresAt = new Date(now.getTime() + ttlMinutes() * 60_000);
    const { rows } = await db.query(
      `insert into confirmations (user_id, cart_id, cart_version, cart_snapshot, total, eta_minutes, delivery_address, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [userId, cart.id, cart.version, JSON.stringify({ restaurant_id: restaurantId, items }), total, etaMinutes, address, expiresAt],
    );
    return {
      confirmation_id: rows[0].id as string,
      expires_at: expiresAt.toISOString(),
      total,
      coupon,
      discount,
      eta_minutes: etaMinutes,
      items,
      delivery_address: address as string,
      needs_second_confirmation: needsSecondYes(total, budget),
      budget,
      over_budget: isOverBudget(total, budget),
      extra_allergens: extraAllergens,
    };
  });
}

export async function placeOrder(userId: string, confirmationId: string, secondConfirmation = false, now = new Date()) {
  const placed = await transaction(async (db) => {
    // Locking the cart first makes a second place_order (or a cart change) wait for this one.
    const cart = await lockCart(db, userId);
    const confirmation = isUuid(confirmationId)
      ? (await db.query("select * from confirmations where id = $1 and user_id = $2", [confirmationId, userId])).rows[0]
      : undefined;
    if (!confirmation || confirmation.used_at) throw new CartError("CONFIRMATION_INVALID");
    if (confirmation.expires_at <= now) throw new CartError("CONFIRMATION_EXPIRED");
    if (confirmation.cart_version !== cart.version) {
      throw new CartError("CONFIRMATION_INVALID", "Your cart changed. Preview the order again");
    }

    const { restaurantId, items, total, budget } = await checkedCart(db, userId, cart.id, now);
    const approved: Line[] = confirmation.cart_snapshot.items;
    const samePrices = items.every((i) => approved.some((a) => a.dish_id === i.dish_id && a.unit_price === i.unit_price));
    if (!samePrices || total !== confirmation.total) {
      throw new CartError("CONFIRMATION_INVALID", "A price or coupon changed. Preview the order again");
    }
    const twice = needsSecondYes(total, budget);
    // A high or over-budget total: the first try is always refused, so the user has to be asked again.
    // Return instead of throwing, because an error would roll back the saved refusal.
    if (twice && !confirmation.second_approval) {
      await db.query("update confirmations set second_approval = true where id = $1", [confirmationId]);
      return null;
    }
    if (twice && !secondConfirmation) throw new CartError("SECOND_CONFIRMATION_REQUIRED");

    await db.query("update confirmations set used_at = $2 where id = $1", [confirmationId, now]);
    const orderId: string = (
      await db.query(
        `insert into orders (user_id, restaurant_id, total, delivery_address, eta_minutes, placed_at, confirmation_id)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [userId, restaurantId, total, confirmation.delivery_address, confirmation.eta_minutes, now, confirmationId],
      )
    ).rows[0].id;
    await db.query(
      `insert into order_items (order_id, dish_id, dish_name, quantity, unit_price)
       select $1, x.dish_id, x.name, x.quantity, x.unit_price
       from jsonb_to_recordset($2::jsonb) as x(dish_id text, name text, quantity int, unit_price int)`,
      [orderId, JSON.stringify(items)],
    );
    await db.query("insert into order_events (order_id, status, at) values ($1, 'PLACED', $2)", [orderId, now]);

    // Empty the cart. The extra allergy was for this one order only.
    await db.query("delete from cart_items where cart_id = $1", [cart.id]);
    await db.query(
      "update carts set version = version + 1, restaurant_id = null, extra_allergens = '{}', updated_at = now() where id = $1",
      [cart.id],
    );
    return { order_id: orderId, status: "PLACED" };
  });
  if (!placed) throw new CartError("SECOND_CONFIRMATION_REQUIRED");
  endGame(userId);
  await clearEaters(userId);
  return placed;
}

// ---- Order status simulator ----
// Status follows the time since the order was placed. It is brought up to date when someone looks,
// so no timer has to run. SIM_SECONDS_PER_MINUTE=2 makes a demo 30 times faster.
const FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

// Locks the user's order, records any steps that are due, and returns it.
async function currentOrder(db: pg.PoolClient, userId: string, orderId: string, now: Date) {
  const order = isUuid(orderId)
    ? (await db.query("select * from orders where id = $1 and user_id = $2 for update", [orderId, userId])).rows[0]
    : undefined;
  if (!order) throw new CartError("NOT_FOUND", "No such order");
  if (order.status === "CANCELLED") return order;

  const secondsPerMinute = Number(process.env.SIM_SECONDS_PER_MINUTE) || 60;
  const eta: number = order.eta_minutes;
  const dueAfter = [0, 1, 3, Math.max(4, Math.round(eta * 0.6)), Math.max(5, eta)]; // simulated minutes
  for (let step = FLOW.indexOf(order.status) + 1; step < FLOW.length; step++) {
    const at = new Date(order.placed_at.getTime() + dueAfter[step]! * secondsPerMinute * 1000);
    if (at > now) break;
    order.status = FLOW[step];
    await db.query("insert into order_events (order_id, status, at) values ($1, $2, $3)", [orderId, order.status, at]);
  }
  await db.query("update orders set status = $2 where id = $1", [orderId, order.status]);
  return order;
}

async function details(db: pg.PoolClient, order: Record<string, any>) {
  const items = await db.query(
    "select dish_id, dish_name, quantity, unit_price from order_items where order_id = $1 order by dish_id",
    [order.id],
  );
  const events = await db.query("select status, at from order_events where order_id = $1 order by at", [order.id]);
  const { id, restaurant_id, total, status, delivery_address, eta_minutes, placed_at } = order;
  return { id, restaurant_id, total, status, delivery_address, eta_minutes, placed_at, items: items.rows, events: events.rows };
}

/** The user's newest orders. */
export async function listOrders(userId: string, limit = 5) {
  const { rows } = await pool.query("select id from orders where user_id = $1 order by placed_at desc limit $2", [userId, limit]);
  return rows as { id: string }[];
}

export function getOrder(userId: string, orderId: string, now = new Date()) {
  return transaction(async (db) => details(db, await currentOrder(db, userId, orderId, now)));
}

export function cancelOrder(userId: string, orderId: string, now = new Date()) {
  return transaction(async (db) => {
    const order = await currentOrder(db, userId, orderId, now);
    if (!["PLACED", "ACCEPTED", "PREPARING"].includes(order.status)) {
      throw new CartError("INVALID_STATUS_TRANSITION", `An order that is ${order.status} cannot be cancelled`);
    }
    order.status = "CANCELLED";
    await db.query("update orders set status = 'CANCELLED' where id = $1", [orderId]);
    await db.query("insert into order_events (order_id, status, at) values ($1, 'CANCELLED', $2)", [orderId, now]);
    return details(db, order);
  });
}
