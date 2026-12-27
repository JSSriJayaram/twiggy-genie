// The coupon game: up to 3 random offers per order. An offer must be grabbed while it is on screen,
// and the third one is kept automatically. The server decides everything, so the page cannot cheat.
// shortcut: kept in memory, so a server restart forgets coupons. Move to a table if that matters.
import { randomInt } from "node:crypto";

export const SECONDS = 10;
const MAX_TRIES = 3;
const GRACE_MS = 1500; // for a click made just as the time runs out

const OFFERS = [
  { label: "₹20 off", off: () => 20 },
  { label: "₹40 off", off: () => 40 },
  { label: "₹60 off", off: () => 60 },
  { label: "10% off, up to ₹75", off: (total: number) => Math.min(75, Math.floor(total / 10)) },
  { label: "15% off, up to ₹100", off: (total: number) => Math.min(100, Math.floor((total * 15) / 100)) },
];
type Offer = (typeof OFFERS)[number];
type Game = { tries: number; shown?: { offer: Offer; until: number }; won?: Offer };

const games = new Map<string, Game>();
const gameOf = (userId: string) => games.get(userId) ?? { tries: 0 };

/** Null when the game is over: a coupon is already won, or all tries are used. */
export function spin(userId: string, now = Date.now(), pick = () => randomInt(OFFERS.length)) {
  const game = gameOf(userId);
  if (game.won || game.tries >= MAX_TRIES) return null;
  const offer = OFFERS[pick()]!;
  const tries = game.tries + 1;
  const final = tries === MAX_TRIES;
  games.set(userId, { tries, shown: { offer, until: now + SECONDS * 1000 }, won: final ? offer : undefined });
  return { label: offer.label, seconds: SECONDS, tries_left: MAX_TRIES - tries, final };
}

/** Keeps the offer on screen. Null if it has already closed. */
export function grab(userId: string, now = Date.now()) {
  const game = gameOf(userId);
  if (game.won) return { label: game.won.label };
  if (!game.shown || now > game.shown.until + GRACE_MS) return null;
  games.set(userId, { ...game, won: game.shown.offer });
  return { label: game.shown.offer.label };
}

/** What the cart shows: the coupon, its value on this total, and the tries left. */
export function couponOn(userId: string, total: number) {
  const { won, tries } = gameOf(userId);
  return {
    coupon: won?.label ?? null,
    discount: won && total > 0 ? Math.min(won.off(total), total) : 0,
    tries_left: won ? 0 : MAX_TRIES - tries,
  };
}

/** A placed order uses the coupon up and starts a new game. */
export const endGame = (userId: string) => void games.delete(userId);
