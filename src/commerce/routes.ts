import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import { sendError } from "../errors.js";
import { addExtraAllergens, addItem, addItemSchema, CartError, clearCart, extraAllergySchema, removeItem, setQuantity, setQuantitySchema, viewCart } from "./cart.js";
import { cancelOrder, getOrder, listOrders, placeOrder, placeOrderSchema, previewOrder } from "./orders.js";
import { addMember, chooseEaters, eatersSchema, memberSchema, premiumSchema, removeMember, setPremium, viewFamily } from "./family.js";
import { loadEater } from "./catalog.js";
import { forfeitPremium, grab, spin } from "./offers.js";
import { getMenu, searchFilters, searchRestaurants } from "./catalog.js";

// Values in a URL are always text, so turn them into the types searchFilters expects.
const number = z.string().regex(/^\d+(\.\d+)?$/).transform(Number);
const searchQuery = z
  .strictObject({
    q: z.string(),
    cuisine: z.string(),
    veg: z.enum(["true", "false"]).transform((v) => v === "true"),
    max_price_band: number,
    min_rating: number,
    max_eta: number,
  })
  .partial()
  // The URL names q and max_eta are called query and max_eta_minutes inside.
  .transform(({ q, max_eta, ...rest }) => ({
    ...rest,
    ...(q !== undefined && { query: q }),
    ...(max_eta !== undefined && { max_eta_minutes: max_eta }),
  }))
  .pipe(searchFilters);

// Runs a cart or order action for the signed-in user and turns a CartError into the standard error shape.
// The result is wrapped as {[key]: result}, or sent as it is when key is null.
const userRoute =
  (key: "cart" | "orders" | null, action: (userId: string, req: Request, res: Response) => Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await action(res.locals.userId, req, res);
      if (result) res.json(key ? { [key]: result } : result);
    } catch (error) {
      if (error instanceof CartError) return sendError(res, error.status, error.code, error.message);
      next(error);
    }
  };

const invalid = (res: Response) => sendError(res, 400, "VALIDATION_FAILED", "Send a dish_id and a quantity from 1 to 100");

export function commerceRoutes() {
  const router = Router();

  router.get("/restaurants", requireAuth, async (req, res, next) => {
    try {
      const filters = searchQuery.safeParse(req.query);
      if (!filters.success) return sendError(res, 400, "VALIDATION_FAILED", "A search filter is not valid");
      res.json(await searchRestaurants(res.locals.userId, filters.data));
    } catch (error) {
      next(error);
    }
  });

  router.get("/restaurants/:id/menu", requireAuth, async (req, res, next) => {
    try {
      const menu = await getMenu(res.locals.userId, req.params.id!);
      if (!menu) return sendError(res, 404, "NOT_FOUND", "No such restaurant");
      res.json(menu);
    } catch (error) {
      next(error);
    }
  });

  router.get("/cart", requireAuth, userRoute("cart", (userId) => viewCart(userId)));
  router.delete("/cart", requireAuth, userRoute("cart", (userId) => clearCart(userId)));
  router.delete("/cart/items/:dish_id", requireAuth, userRoute("cart", (userId, req) => removeItem(userId, req.params.dish_id!)));

  router.post(
    "/cart/allergens",
    requireAuth,
    userRoute("cart", async (userId, req, res) => {
      const body = extraAllergySchema.safeParse(req.body);
      if (!body.success) return void sendError(res, 400, "VALIDATION_FAILED", "Send a list of known allergens");
      return addExtraAllergens(userId, body.data.allergens);
    }),
  );

  router.post(
    "/cart/items",
    requireAuth,
    userRoute("cart", async (userId, req, res) => {
      const body = addItemSchema.safeParse(req.body);
      if (!body.success) return void invalid(res);
      return addItem(userId, body.data.dish_id, body.data.quantity);
    }),
  );

  router.put(
    "/cart/items/:dish_id",
    requireAuth,
    userRoute("cart", async (userId, req, res) => {
      const body = setQuantitySchema.safeParse(req.body);
      if (!body.success) return void invalid(res);
      return setQuantity(userId, req.params.dish_id!, body.data.quantity);
    }),
  );

  router.post("/offers/spin", requireAuth, async (_req, res, next) => {
    try {
      const eater = await loadEater(res.locals.userId);
      const offer = spin(res.locals.userId, Date.now(), undefined, eater.premium && eater.eating.length >= 2);
      if (!offer) return sendError(res, 409, "NO_TRIES_LEFT", "No tries left for this order");
      res.json(offer);
    } catch (error) {
      next(error);
    }
  });

  // The Big Plate: the family tree and who the next order is for.
  const bad = (res: Response, message: string) => void sendError(res, 400, "VALIDATION_FAILED", message);
  const afterChange = async (userId: string) => {
    const eater = await loadEater(userId);
    if (!eater.premium || eater.eating.length < 2) forfeitPremium(userId);
    return viewFamily(userId);
  };
  router.get("/family", requireAuth, userRoute(null, (userId) => viewFamily(userId)));
  router.post(
    "/family",
    requireAuth,
    userRoute(null, async (userId, req, res) => {
      const body = memberSchema.safeParse(req.body);
      if (!body.success) return bad(res, "Send a name, relation, diet and allergies");
      return (await addMember(userId, body.data)) ?? bad(res, "Your family tree is full");
    }),
  );
  router.delete(
    "/family/:id",
    requireAuth,
    userRoute(null, async (userId, req) => {
      await removeMember(userId, req.params.id!);
      return afterChange(userId);
    }),
  );
  router.put(
    "/family/eaters",
    requireAuth,
    userRoute(null, async (userId, req, res) => {
      const body = eatersSchema.safeParse(req.body);
      if (!body.success || !(await chooseEaters(userId, body.data.eaters))) return bad(res, "Choose people from your family tree");
      return afterChange(userId);
    }),
  );
  router.put(
    "/family/premium",
    requireAuth,
    userRoute(null, async (userId, req, res) => {
      const body = premiumSchema.safeParse(req.body);
      if (!body.success) return bad(res, "Send premium as true or false");
      await setPremium(userId, body.data.premium);
      return afterChange(userId);
    }),
  );
  router.post("/offers/grab", requireAuth, (_req, res) => {
    const won = grab(res.locals.userId);
    if (!won) return sendError(res, 409, "OFFER_CLOSED", "Too late, that offer has closed");
    res.json(won);
  });

  router.post("/orders/preview", requireAuth, userRoute(null, (userId) => previewOrder(userId)));
  router.get("/orders", requireAuth, userRoute("orders" as const, (userId) => listOrders(userId)));
  router.get("/orders/:id", requireAuth, userRoute(null, (userId, req) => getOrder(userId, req.params.id!)));
  router.post("/orders/:id/cancel", requireAuth, userRoute(null, (userId, req) => cancelOrder(userId, req.params.id!)));

  router.post(
    "/orders",
    requireAuth,
    userRoute(null, async (userId, req, res) => {
      const body = placeOrderSchema.safeParse(req.body);
      if (!body.success) return void sendError(res, 400, "VALIDATION_FAILED", "Send a confirmation_id");
      return placeOrder(userId, body.data.confirmation_id, body.data.second_confirmation);
    }),
  );

  return router;
}
