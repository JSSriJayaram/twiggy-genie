// Passwords are never stored. We store a salted scrypt hash, which is slow to guess on purpose.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

// Stored as "salt:hash". The salt is random, so equal passwords get different hashes.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", hash = ""] = stored.split(":");
  const expected = Buffer.from(hash, "hex");
  if (expected.length !== 64) return false;
  const actual = await scryptAsync(password, Buffer.from(salt, "hex"), 64);
  // timingSafeEqual takes the same time for a near miss and a far miss.
  return timingSafeEqual(actual, expected);
}
