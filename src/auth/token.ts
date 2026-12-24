// Bearer tokens: a random string given to the user. The database keeps only its hash.
// These are plain functions (no Express), so the MCP server can use them too.
import { createHmac, randomBytes } from "node:crypto";
import { pool } from "../db/pool.js";

const TOKEN_DAYS = 7;

export function tokenSecret(): string {
  const secret = process.env.TOKEN_SECRET;
  if (!secret || secret === "change-me" || secret.length < 32) {
    throw new Error("TOKEN_SECRET must be set to at least 32 characters (openssl rand -hex 32)");
  }
  return secret;
}

// HMAC = a hash mixed with our secret. A stolen database is useless without the secret.
export function hashToken(token: string): string {
  return createHmac("sha256", tokenSecret()).update(token).digest("hex");
}

export async function createToken(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool.query(
    "insert into tokens (user_id, token_hash, expires_at) values ($1, $2, now() + make_interval(days => $3))",
    [userId, hashToken(token), TOKEN_DAYS],
  );
  return token;
}

// Takes the "Authorization" header. Returns the user id, or null if the token is not valid.
export async function userIdFromAuthHeader(header: string | undefined): Promise<string | null> {
  const token = header?.match(/^Bearer +(\S+)$/i)?.[1];
  if (!token) return null;
  const { rows } = await pool.query(
    "select user_id from tokens where token_hash = $1 and revoked_at is null and expires_at > now()",
    [hashToken(token)],
  );
  return rows[0]?.user_id ?? null;
}
