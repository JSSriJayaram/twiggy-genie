// What the model can do. Every tool only calls a function in src/commerce/, so diet, allergy, city and
// opening-hour rules are the same as everywhere else.
// There is on purpose no tool that places or cancels an order, or changes the profile.
import { z } from "zod";
import { addExtraAllergens, addItem, addItemSchema, CartError, clearCart, extraAllergySchema, removeItem, setQuantity, viewCart } from "../commerce/cart.js";
import { needsEaters, PICK_FIRST } from "../commerce/family.js";
import { getMenu, searchFilters, searchRestaurants } from "../commerce/catalog.js";
import { getOrder, listOrders, previewOrder } from "../commerce/orders.js";
import type { ToolSpec } from "./model.js";

export type Bill = Awaited<ReturnType<typeof previewOrder>>;

type Tool = { description: string; input: z.ZodType; run: (userId: string, args: any, food?: Food) => Promise<unknown> };
type Food = "veg" | "nonveg"; // the website's switch

const tool = <T extends z.ZodType>(description: string, input: T, run: (userId: string, args: z.output<T>, food?: Food) => Promise<unknown>): Tool => ({
  description,
  input,
  run,
});

const none = z.strictObject({});
const dishId = addItemSchema.shape.dish_id;

// Short answers: the free model plan allows only a few thousand tokens a minute.
const shortCart = async (userId: string) => {
  const { restaurant_name, items, total, over_budget } = await viewCart(userId);
  return {
    restaurant_name,
    items: items.map(({ dish_id, name, quantity, line_total, blocked_reason }) => ({ dish_id, name, quantity, line_total, ...(blocked_reason && { blocked_reason }) })),
    total,
    over_budget,
  };
};
const changed = async (userId: string, change: Promise<unknown>) => {
  await change;
  return shortCart(userId);
};

export const TOOLS: Record<string, Tool> = {
  search_dishes: tool(
    "Restaurants and dishes near the user that fit their diet and allergies. All filters are optional.",
    searchFilters,
    async (userId, filters, food) => {
      const wanted = food === "veg" ? { ...filters, veg: true } : filters;
      const { restaurants } = await searchRestaurants(userId, wanted, new Date(), food === "nonveg");
      // Closed places cannot be ordered from, so the model does not see them. Open ones come first in the search.
      const open = restaurants.filter((r) => r.is_open).slice(0, 4);
      return {
        ...(!open.length && { note: "Nothing open matches. Try fewer filters, or tell the user these places are closed now." }),
        restaurants: open.map((r) => ({
          id: r.id,
          name: r.name,
          cuisine: r.cuisine,
          rating: r.rating,
          dishes: r.dishes.slice(0, 3).map((d) => ({ id: d.id, name: d.name, price: d.price, veg: d.veg_type, spice: d.spice_level, eta: d.eta_minutes })),
        })),
      };
    },
  ),
  get_menu: tool("All dishes of one restaurant that the user can eat.", z.strictObject({ restaurant_id: z.string().max(10) }), async (userId, { restaurant_id }) => {
    const menu = await getMenu(userId, restaurant_id);
    if (!menu) throw new CartError("NOT_FOUND", "No such restaurant");
    return {
      open: menu.is_open,
      hidden_count: menu.hidden_count,
      dishes: menu.dishes.map((d) => ({ id: d.id, name: d.name, price: d.price, veg: d.veg_type, spice: d.spice_level, eta: d.eta_minutes })),
    };
  }),
  view_cart: tool("The cart and its total.", none, (userId) => shortCart(userId)),
  add_to_cart: tool("Add a dish to the cart. A cart holds one restaurant.", addItemSchema, (userId, a) => changed(userId, addItem(userId, a.dish_id, a.quantity))),
  set_quantity: tool("Change the quantity of a dish already in the cart.", addItemSchema, (userId, a) => changed(userId, setQuantity(userId, a.dish_id, a.quantity))),
  remove_from_cart: tool("Remove one dish from the cart.", z.strictObject({ dish_id: dishId }), (userId, a) => changed(userId, removeItem(userId, a.dish_id))),
  clear_cart: tool("Empty the cart. Ask the user first.", none, (userId) => changed(userId, clearCart(userId))),
  add_extra_allergy: tool("Add an allergy for this order only, before choosing food.", extraAllergySchema, (userId, a) =>
    changed(userId, addExtraAllergens(userId, a.allergens)),
  ),
  preview_order: tool("Show the user the bill for the cart. Use it when they want to order.", none, async (userId) => {
    if (await needsEaters(userId)) throw new CartError("VALIDATION_FAILED", PICK_FIRST);
    return previewOrder(userId);
  }),
  track_order: tool("Status of the user's latest order.", none, async (userId) => {
    const [latest] = await listOrders(userId, 1);
    if (!latest) throw new CartError("NOT_FOUND", "You have no orders yet");
    const { status, total, eta_minutes } = await getOrder(userId, latest.id);
    return { status, total, eta_minutes };
  }),
};

export const TOOL_SPECS: ToolSpec[] = Object.entries(TOOLS).map(([name, { description, input }]) => {
  const { $schema, ...parameters } = z.toJSONSchema(input, { io: "input" }) as Record<string, unknown>;
  return { type: "function", function: { name, description, parameters } };
});
