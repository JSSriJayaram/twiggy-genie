// No database needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blockedReason, isOpen, travelMinutes } from "../src/commerce/rules.js";

const paneer = { veg_type: "veg", jain_friendly: false, allergens: ["dairy"] };
const omelette = { veg_type: "egg", jain_friendly: false, allergens: ["egg"] };
const chicken = { veg_type: "nonveg", jain_friendly: false, allergens: [] };
const eater = (diet: string, allergens: string[] = []) => ({ diet, allergens });

test("diet and allergen rules", () => {
  assert.equal(blockedReason(paneer, eater("veg")), null);
  assert.equal(blockedReason(paneer, eater("veg", ["dairy"])), "ALLERGEN_CONFLICT");
  assert.equal(blockedReason(paneer, eater("jain")), "DIET_CONFLICT");
  assert.equal(blockedReason(omelette, eater("veg")), "DIET_CONFLICT");
  assert.equal(blockedReason(omelette, eater("eggetarian")), null);
  assert.equal(blockedReason(chicken, eater("eggetarian")), "DIET_CONFLICT");
  assert.equal(blockedReason(chicken, eater("nonveg")), null);
  assert.equal(blockedReason(paneer, eater("something else")), "DIET_CONFLICT");
});

test("opening hours in India time, including past midnight", () => {
  process.env.CHECK_OPENING_HOURS = "true";
  const day = { is_open: true, opens_at: "10:00:00", closes_at: "23:00:00" };
  const night = { is_open: true, opens_at: "18:00:00", closes_at: "02:00:00" };
  const at = (ist: string) => new Date(`2026-12-24T${ist}:00+05:30`);
  assert.equal(isOpen(day, at("09:59")), false);
  assert.equal(isOpen(day, at("10:00")), true);
  assert.equal(isOpen(day, at("23:00")), false);
  assert.equal(isOpen(night, at("01:30")), true);
  assert.equal(isOpen(night, at("02:00")), false);
  assert.equal(isOpen(night, at("13:00")), false);
  assert.equal(isOpen({ ...day, is_open: false }, at("12:00")), false);
});

test("travel time is about 3 minutes per km", () => {
  const here = { lat: 13, lng: 80 };
  assert.equal(travelMinutes(here, here), 0);
  assert.equal(travelMinutes(here, { lat: 13.09, lng: 80 }), 31); // about 10 km
});
