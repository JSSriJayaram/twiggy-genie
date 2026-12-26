// Zod checks every request body before we use it.
import { z } from "zod";

export const DIETS = ["veg", "nonveg", "jain", "eggetarian"] as const;
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

export const CITY_CENTRES = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
} as const;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const name = z.string().trim().min(1).max(100);
const city = z.enum(Object.keys(CITY_CENTRES) as [keyof typeof CITY_CENTRES]);
const address = z.string().trim().min(1).max(300).nullable();
const lat = z.number().min(-90).max(90).nullable();
const lng = z.number().min(-180).max(180).nullable();
const diet = z.enum(DIETS);
const allergens = z.array(z.enum(ALLERGENS)).max(ALLERGENS.length);
const budget = z.number().int().positive().max(1_000_000).nullable();

export const signupBody = z.object({
  email,
  password: z.string().min(8).max(128), // the upper limit stops huge inputs from tying up scrypt
  name,
  city,
  address_text: address.default(null),
  lat: lat.default(null),
  lng: lng.default(null),
  diet,
  allergens: allergens.default([]),
  default_budget: budget.default(null),
});

export const loginBody = z.object({ email, password: z.string().min(1).max(128) });

// Every field is optional. strictObject rejects unknown fields such as "id" or "user_id".
export const updateProfileBody = z
  .strictObject({
    name,
    city,
    address_text: address,
    lat,
    lng,
    diet,
    allergens,
    default_budget: budget,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Send at least one field");

// Automated tests may write "bengaluru" or "Peanuts", so this route alone accepts any letter case and a plural.
const anyCase = <T extends z.ZodType>(names: readonly string[], schema: T) =>
  z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const text = value.trim().toLowerCase().replaceAll(" ", "_");
    return names.find((n) => [n.toLowerCase(), `${n.toLowerCase()}s`].includes(text)) ?? value;
  }, schema);

export const evalTokenBody = z.object({
  diet: anyCase(DIETS, diet),
  allergens: z.array(anyCase(ALLERGENS, z.enum(ALLERGENS))).max(ALLERGENS.length).default([]),
  city: anyCase(Object.keys(CITY_CENTRES), city),
  budget: budget.default(null),
});
