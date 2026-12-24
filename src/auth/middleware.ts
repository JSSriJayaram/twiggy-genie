import type { NextFunction, Request, Response } from "express";
import { sendError } from "../errors.js";
import { userIdFromAuthHeader } from "./token.js";

// Put this in front of every private route. The route then reads res.locals.userId.
// The user id comes from the token only, never from the URL, query or body.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = await userIdFromAuthHeader(req.headers.authorization);
    if (!userId) return sendError(res, 401, "UNAUTHENTICATED", "Missing, invalid or expired token");
    res.locals.userId = userId;
    next();
  } catch (error) {
    next(error); // Express 4 does not catch errors from async functions by itself
  }
}
