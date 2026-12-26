// Allows `max` requests per client address (or per `keyOf`) in each time window. Counts are kept in memory.
import type { NextFunction, Request, Response } from "express";
import { sendError } from "./errors.js";

export function rateLimit(max: number, windowMs: number, keyOf?: (req: Request, res: Response) => string) {
  const hits = new Map<string, number>();
  // Start a fresh window by forgetting all counts. unref: this timer must not keep Node running.
  setInterval(() => hits.clear(), windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = keyOf?.(req, res) ?? req.ip ?? "unknown";
    const count = (hits.get(key) ?? 0) + 1;
    hits.set(key, count);
    if (count > max) return sendError(res, 429, "RATE_LIMITED", "Too many requests, try again later");
    next();
  };
}
