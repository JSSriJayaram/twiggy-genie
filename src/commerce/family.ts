// Dawat: group ordering. A user keeps a family tree and says who the next order is for.
// Every chosen person's diet and allergies are then enforced by loadEater, so search, menu,
// cart, preview and place all obey them.
import { z } from "zod";
import { ALLERGENS, DIETS } from "../auth/schemas.js";
import { pool } from "../db/pool.js";

export const MAX_MEMBERS = 12;
export const memberSchema = z.strictObject({
  name: z.string().trim().min(1).max(40),
  relation: z.enum(["parent", "partner", "sibling", "child", "friend"]),
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(ALLERGENS)).max(ALLERGENS.length),
});
export const eatersSchema = z.strictObject({ eaters: z.array(z.string().max(40)).min(1).max(MAX_MEMBERS + 1) });
export const premiumSchema = z.strictObject({ premium: z.boolean() });

type Db = Pick<typeof pool, "query">;
type Member = { id: string; name: string; relation: string; diet: string; allergens: string[] };

export async function viewFamily(userId: string, db: Db = pool) {
  const members: Member[] = (
    await db.query("select id, name, relation, diet, allergens from family_members where user_id = $1 order by created_at, id", [userId])
  ).rows;
  const row = (await db.query("select eaters, premium from dawat where user_id = $1", [userId])).rows[0];
  // A removed person drops out of the choice.
  const eaters: string[] | null = row?.eaters?.filter((id: string) => id === "me" || members.some((m) => m.id === id)) ?? null;
  return { members, eaters: eaters?.length ? eaters : null, premium: Boolean(row?.premium) };
}

// A change in who eats makes an open preview out of date, like any change to the cart.
const staleCart = (userId: string) => pool.query("update carts set version = version + 1 where user_id = $1", [userId]);

/** Null if the tree is full. */
export async function addMember(userId: string, member: z.infer<typeof memberSchema>) {
  const result = await pool.query(
    `insert into family_members (user_id, name, relation, diet, allergens)
     select $1, $2, $3, $4, $5 where (select count(*) from family_members where user_id = $1) < $6`,
    [userId, member.name, member.relation, member.diet, member.allergens, MAX_MEMBERS],
  );
  return result.rowCount ? viewFamily(userId) : null;
}

export async function removeMember(userId: string, memberId: string) {
  await pool.query("delete from family_members where user_id = $1 and id::text = $2", [userId, memberId]);
  await staleCart(userId);
  return viewFamily(userId);
}

/** Null if someone chosen is not in this user's tree. */
export async function chooseEaters(userId: string, eaters: string[]) {
  const { members } = await viewFamily(userId);
  if (!eaters.every((id) => id === "me" || members.some((m) => m.id === id))) return null;
  await pool.query(
    "insert into dawat (user_id, eaters) values ($1, $2) on conflict (user_id) do update set eaters = excluded.eaters",
    [userId, [...new Set(eaters)]],
  );
  await staleCart(userId);
  return viewFamily(userId);
}

export async function setPremium(userId: string, premium: boolean) {
  await pool.query(
    "insert into dawat (user_id, premium) values ($1, $2) on conflict (user_id) do update set premium = excluded.premium",
    [userId, premium],
  );
  return viewFamily(userId);
}

/** After an order, the next one must be chosen again. */
export const clearEaters = (userId: string) => pool.query("update dawat set eaters = null where user_id = $1", [userId]);

/** The website calls this before a bill. MCP and the REST order routes do not. */
export async function needsEaters(userId: string) {
  const { members, eaters } = await viewFamily(userId);
  return members.length > 0 && !eaters;
}
export const PICK_FIRST = "Pick who the food is for under your tummy first. Only me is fine.";
