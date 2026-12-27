// The chat endpoints. The answer is a stream of server-sent events: text, tool, preview, order, error, done.
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/middleware.js";
import { CartError } from "../commerce/cart.js";
import { needsEaters, PICK_FIRST } from "../commerce/family.js";
import { previewOrder } from "../commerce/orders.js";
import { sendError } from "../errors.js";
import { rateLimit } from "../rateLimit.js";
import { confirm, newSession, runTurn, type Send, type Session, setPreview, type Turn } from "./agent.js";
import type { Model } from "./model.js";

const chatBody = z.strictObject({ message: z.string().trim().min(1).max(500), food: z.enum(["veg", "nonveg"]).optional() });
const confirmBody = z.strictObject({ preview: z.number().int().positive() });

export function chatRoutes(model: Model | null) {
  const router = Router();
  const sessions = new Map<string, Session>();
  const sessionOf = (userId: string) => sessions.get(userId) ?? sessions.set(userId, newSession()).get(userId)!;
  // Per user, not per address, so one person cannot use up the free model limit.
  const limit = rateLimit(Number(process.env.CHAT_RATE_LIMIT) || 10, 60_000, (_req, res) => res.locals.userId);

  // Runs one turn at a time for each user and streams what happens.
  const stream =
    (work: (userId: string, session: Session, body: any, send: Send) => Promise<Turn> | null): RequestHandler =>
    async (req, res: Response) => {
      const userId: string = res.locals.userId;
      const session = sessionOf(userId);
      if (session.busy) return sendError(res, 429, "RATE_LIMITED", "Wait for the current reply to finish");
      const send: Send = (event, data) => {
        if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform" });
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      session.busy = true;
      try {
        const running = work(userId, session, req.body, send);
        if (!running) return sendError(res, 409, "CONFIRMATION_INVALID", "That preview is no longer current. Review the order again");
        const turn = await running;
        console.log("turn", JSON.stringify({ ...turn, tool_calls: turn.tool_calls.map((c) => c.name) }));
        res.write(`event: done\ndata: ${JSON.stringify(turn)}\n\n`);
        res.end();
      } catch (error) {
        console.error("Chat failed:", (error as Error).message);
        if (!res.headersSent) return sendError(res, 500, "INTERNAL_ERROR", "Something went wrong");
        send("error", { message: "Something went wrong" });
        res.end();
      } finally {
        session.busy = false;
      }
    };

  const checked =
    (schema: z.ZodType, message: string): RequestHandler =>
    (req, res, next) =>
      schema.safeParse(req.body).success ? next() : sendError(res, 400, "VALIDATION_FAILED", message);

  router.post(
    "/chat",
    requireAuth,
    limit,
    checked(chatBody, "Send a message of 1 to 500 characters"),
    stream((userId, session, body, send) => {
      session.food = body.food;
      return runTurn(userId, session, body.message.trim(), model, send);
    }),
  );

  // The Confirm button. The browser names the preview it is showing; the confirmation id stays here.
  router.post(
    "/chat/confirm",
    requireAuth,
    limit,
    checked(confirmBody, "Send the preview number"),
    stream((userId, session, body, send) => {
      const pending = session.pending;
      return pending?.number === body.preview ? confirm(userId, session, pending!, send, "Confirm") : null;
    }),
  );

  // "Review order" in the cart panel: the same bill, without asking the model.
  router.post("/chat/preview", requireAuth, limit, async (_req, res, next) => {
    try {
      const session = sessionOf(res.locals.userId);
      if (session.busy) return sendError(res, 429, "RATE_LIMITED", "Wait for the current reply to finish");
      if (await needsEaters(res.locals.userId)) return sendError(res, 409, "PICK_EATERS", PICK_FIRST);
      const bill = await previewOrder(res.locals.userId);
      setPreview(session, bill, (_event, data) => res.json(data));
    } catch (error) {
      if (error instanceof CartError) return sendError(res, error.status, error.code, error.message);
      next(error);
    }
  });

  // "New chat".
  router.delete("/chat", requireAuth, (_req, res) => {
    sessions.delete(res.locals.userId);
    res.status(204).end();
  });

  return router;
}
