import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import { sendError } from "../errors.js";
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

export function commerceRoutes() {
  const router = Router();

  router.get("/restaurants", requireAuth, async (req, res, next) => {
    try {
      const filters = searchQuery.safeParse(req.query);
      if (!filters.success) return sendError(res, 400, "VALIDATION_FAILED", "A search filter is not valid");
      res.json({ restaurants: await searchRestaurants(res.locals.userId, filters.data) });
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

  return router;
}
