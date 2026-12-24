import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import type { z } from "zod";
import { pool } from "../db/pool.js";
import { sendError } from "../errors.js";
import { rateLimit } from "../rateLimit.js";
import { requireAuth } from "./middleware.js";
import { checkPassword, hashPassword } from "./password.js";
import { CITY_CENTRES, evalTokenBody, loginBody, signupBody, updateProfileBody } from "./schemas.js";
import { createToken } from "./token.js";

// The columns a user may see. password_hash is deliberately not here.
const PROFILE = "id, email, name, city, address_text, lat, lng, diet, allergens, default_budget, created_at";

const MINUTE = 60_000;

// Express 4 does not catch errors from async functions, so pass them to the error handler.
const handle =
  (route: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    route(req, res).catch(next);

// Returns the checked body, or sends a 400 and returns undefined.
function parseBody<T extends z.ZodType>(schema: T, req: Request, res: Response): z.output<T> | undefined {
  const result = schema.safeParse(req.body);
  if (result.success) return result.data;
  const message = result.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
  sendError(res, 400, "VALIDATION_FAILED", message);
  return undefined;
}

// Saves a new user. Returns the new id. $1..$10 keep the input out of the SQL text (no injection).
async function insertUser(user: z.output<typeof signupBody>): Promise<string> {
  const { rows } = await pool.query(
    `insert into users (email, password_hash, name, city, address_text, lat, lng, diet, allergens, default_budget)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [
      user.email,
      await hashPassword(user.password),
      user.name,
      user.city,
      user.address_text,
      user.lat,
      user.lng,
      user.diet,
      user.allergens,
      user.default_budget,
    ],
  );
  return rows[0].id;
}

export function authRoutes() {
  const router = Router();

  router.post(
    "/auth/signup",
    rateLimit(10, 15 * MINUTE),
    handle(async (req, res) => {
      const body = parseBody(signupBody, req, res);
      if (!body) return;
      try {
        const userId = await insertUser(body);
        res.status(201).json({ token: await createToken(userId) });
      } catch (error) {
        // 23505 = Postgres "unique violation": the email is taken.
        if ((error as { code?: string }).code !== "23505") throw error;
        sendError(res, 409, "VALIDATION_FAILED", "This email is already registered");
      }
    }),
  );

  // A hash of a random password, checked when the email is unknown.
  // Then "no such email" takes as long as "wrong password", so nobody can tell which emails exist.
  const dummyHash = hashPassword(randomUUID());

  router.post(
    "/auth/login",
    rateLimit(10, 15 * MINUTE),
    handle(async (req, res) => {
      const body = parseBody(loginBody, req, res);
      if (!body) return;
      const { rows } = await pool.query("select id, password_hash from users where lower(email) = $1", [body.email]);
      const ok = await checkPassword(body.password, rows[0]?.password_hash ?? (await dummyHash));
      if (!rows[0] || !ok) return sendError(res, 401, "UNAUTHENTICATED", "Wrong email or password");
      res.json({ token: await createToken(rows[0].id) });
    }),
  );

  router.get(
    "/me",
    requireAuth,
    handle(async (_req, res) => {
      const { rows } = await pool.query(`select ${PROFILE} from users where id = $1`, [res.locals.userId]);
      res.json(rows[0]);
    }),
  );

  router.put(
    "/me",
    requireAuth,
    handle(async (req, res) => {
      const body = parseBody(updateProfileBody, req, res);
      if (!body) return;
      // Column names come from our own Zod schema (unknown keys are rejected), values are parameters.
      const fields = Object.entries(body);
      const assignments = fields.map(([column], i) => `${column} = $${i + 2}`).join(", ");
      const { rows } = await pool.query(`update users set ${assignments} where id = $1 returning ${PROFILE}`, [
        res.locals.userId,
        ...fields.map(([, value]) => value),
      ]);
      res.json(rows[0]);
    }),
  );

  // Test-only route for automated evaluation. It does not exist unless switched on.
  if (process.env.ENABLE_EVAL_ROUTES === "true") {
    router.post(
      "/eval/token",
      rateLimit(60, MINUTE),
      handle(async (req, res) => {
        const body = parseBody(evalTokenBody, req, res);
        if (!body) return;
        const userId = await insertUser({
          email: `eval-${randomUUID()}@eval.invalid`,
          password: randomUUID(), // never returned, so nobody can log in as this user
          name: "Eval User",
          city: body.city,
          address_text: `City centre, ${body.city}`, // ordering needs a delivery address
          ...CITY_CENTRES[body.city],
          diet: body.diet,
          allergens: body.allergens,
          default_budget: body.budget,
        });
        res.status(201).json({ token: await createToken(userId) });
      }),
    );
  }

  return router;
}
