import assert from "node:assert/strict";
import { test } from "node:test";
import { couponOn, endGame, grab, spin } from "../src/commerce/offers.js";

test("an offer must be grabbed in time, and it lowers the total", () => {
  assert.ok(spin("a", 0, () => 0));
  assert.equal(grab("a", 60_000), null); // too late
  assert.ok(spin("a", 0, () => 1));
  assert.deepEqual(grab("a", 5_000), { label: "₹40 off" });
  assert.equal(couponOn("a", 300).discount, 40);
  assert.equal(spin("a"), null); // one coupon per order
  endGame("a");
  assert.equal(couponOn("a", 300).discount, 0);
});

test("the third try is the last and is kept without grabbing", () => {
  spin("b", 0, () => 0);
  spin("b", 0, () => 0);
  assert.equal(spin("b", 0, () => 2)!.final, true);
  assert.equal(spin("b"), null);
  assert.equal(couponOn("b", 300).discount, 60);
  assert.equal(couponOn("b", 30).discount, 29); // the bill never reaches zero
});
