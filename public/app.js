import { ring } from "./tasty.js";
import { burst, couponGame, entrance, feast, fly } from "./fx.js";
// The web app. All text from the model or the dataset is added with textContent, never as HTML.
const $ = (selector, root = document) => root.querySelector(selector);
let token = sessionStorage.getItem("token");

// Makes an element. Strings become text nodes, so nothing is ever read as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}
const rupees = (n) => `₹${n}`;

function notice(message = "") {
  $("#notice").textContent = message;
  $("#notice").hidden = !message;
}

async function request(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { ...(body && { "content-type": "application/json" }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  if (response.ok) return response;
  if (response.status === 401 && token) signOut();
  const data = await response.json().catch(() => null);
  throw Object.assign(new Error(data?.error?.message ?? "The server did not answer. Try again"), { code: data?.error?.code });
}
const api = async (method, path, body) => {
  const response = await request(method, path, body);
  return response.status === 204 ? null : response.json();
};
// Runs an action and shows its error, if any, at the top of the page.
const attempt = async (work) => {
  notice();
  try {
    await work();
  } catch (error) {
    notice(error.message);
  }
};

// ---- Screens ----
function show(view) {
  window.scrollTo(0, 0);
  for (const id of ["auth", "chat", "dawat", "orders", "profile"]) $(`#${id}`).hidden = id !== view;
  $("nav").hidden = view === "auth";
  for (const button of document.querySelectorAll("nav [data-view]")) button.ariaCurrent = button.dataset.view === view ? "page" : null;
  if (view === "chat") attempt(loadCart);
  if (view === "dawat") attempt(async () => drawTree(await api("GET", "/family")));
  if (view === "orders") attempt(loadOrders);
  if (view === "profile") attempt(loadProfile);
}
function signIn(newToken) {
  token = newToken;
  sessionStorage.setItem("token", token);
  show("chat");
  entrance();
}
function signOut() {
  token = null;
  sessionStorage.removeItem("token");
  sessionStorage.removeItem("genie");
  // A fresh page, so nothing of this user (profile, cart, orders, chat) is left for the next one.
  location.reload();
}

// ---- Profile forms (sign up and edit share the fields) ----
for (const slot of document.querySelectorAll(".profile-fields")) slot.append($("#profile-template").content.cloneNode(true));

function profileFrom(form) {
  const data = new FormData(form);
  return {
    ...Object.fromEntries(data),
    allergens: data.getAll("allergens"),
    default_budget: data.get("default_budget") ? Number(data.get("default_budget")) : null,
  };
}
let savedCity;
async function loadProfile() {
  const me = await api("GET", "/me");
  const form = $("#profile-form");
  savedCity = me.city;
  for (const name of ["name", "city", "address_text", "diet", "default_budget"]) form.elements[name].value = me[name] ?? "";
  for (const box of form.querySelectorAll("[name=allergens]")) box.checked = me.allergens.includes(box.value);
}

// ---- Chat ----
function bubble(who, text = "") {
  const node = el("div", { className: `message ${who}`, textContent: text });
  $("#log").append(node);
  node.scrollIntoView({ block: "end" });
  return node;
}

let lastConfirm; // the button of the newest bill
let lastPreview;

// Which drawing fits a dish, guessed from its name. The first match wins.
const DRAWINGS = [
  ["drink", /lassi|shake|juice|coffee|tea|chai|soda|cooler|milk\b/i],
  ["sweet", /custard|chikki|jamun|halwa|kheer|ice cream|cake|brownie|rasmalai|rasgulla|payasam|sweet(?! corn)|kulfi|pastry/i],
  ["rice", /biryani|rice|pulao|khichdi|pongal/i],
  ["noodles", /noodle|chow|hakka|pasta|maggi|ramen/i],
  ["dosa", /dosa|uttapam|idli/i],
  ["roll", /roll|wrap|frankie|burger|sandwich|shawarma/i],
  ["bread", /naan|roti|paratha|kulcha|poori|puri|bread|pizza|chapati/i],
  ["curry", /chicken|mutton|rogan|fish|prawn|egg|curry|masala|paneer|dal|gravy|sambar|korma|soup|manchurian|kofta|chole|rajma/i],
];
const drawingOf = (name) => DRAWINGS.find(([, words]) => words.test(name))?.[0] ?? "plate";
const VEG = { veg: "Veg", egg: "Contains egg", nonveg: "Non-veg" };

// Food cards. "Add" uses the same cart route as everywhere else, so every safety rule applies.
const flip = (card) => card.animate([{ transform: "perspective(700px) rotateY(0)" }, { transform: "perspective(700px) rotateY(360deg)" }], { duration: 700, easing: "ease-in-out" });
function foodCards({ dishes }) {
  const cards = dishes.map((dish) => {
    const add = el("button", { className: "add", textContent: "Add", ariaLabel: `Add ${dish.name}` });
    // A refusal is shown on the card itself, where the user is looking.
    const why = el("p", { className: "warn", role: "alert" });
    const put = () => api("POST", "/cart/items", { dish_id: dish.id, quantity: 1 });
    add.onclick = async () => {
      why.textContent = "";
      try {
        await put().catch(async (error) => {
          // A cart holds one restaurant. Emptying it is the user's choice.
          const fresh = error.code === "CART_MIXED_RESTAURANTS" && window.confirm("Your cart has dishes from another restaurant. Empty it and add this one?");
          if (!fresh) throw error;
          await api("DELETE", "/cart");
          await put();
        });
        add.textContent = "Added";
        fly(add.closest(".food").querySelector("img"), $("#tummy"));
        await loadCart();
      } catch (error) {
        why.textContent = error.message;
      }
    };
    return el(
      "article",
      { className: `food ${dish.veg}` },
      el("img", {
        className: "photo",
        src: `food/photos/${dish.name.replace(/ \(.*\)$/, "").toLowerCase().replaceAll(" ", "-")}.jpg`,
        alt: "",
        onclick: (event) => flip(event.target.closest(".food")),
        // No photo for this dish: show the drawing.
        onerror: (event) => {
          event.target.onerror = null;
          event.target.className = "";
          event.target.src = `food/${drawingOf(dish.name)}.svg`;
        },
      }),
      el("h3", {}, el("span", { className: `mark ${dish.veg}`, title: VEG[dish.veg], role: "img", ariaLabel: VEG[dish.veg] }), dish.name),
      dish.at && el("p", { textContent: dish.at }),
      el("p", { textContent: `${"🌶".repeat(dish.spice) || "Not spicy"}${dish.eta ? `  ${dish.eta} min` : ""}` }),
      el("div", { className: "price" }, el("strong", { textContent: rupees(dish.price) }), add),
      why,
    );
  });
  const node = el("div", { className: "cards" }, ...cards);
  $("#log").append(node);
  node.scrollIntoView({ block: "end" });
  return node;
}

// Dishes on a turning drum. Tapping one asks for it.
function carousel() {
  const dishes = [["rice", "Biryani"], ["dosa", "Dosa"], ["bread", "Paratha"], ["curry", "Paneer"], ["sweet", "Sweets"], ["noodles", "Noodles"], ["roll", "Kathi roll"]];
  const faces = dishes.map(([picture, name], i) => {
    const face = el(
      "button",
      {
        onclick: () => {
          $("#ask").elements.message.value = name;
          $("#ask").requestSubmit();
        },
      },
      el("img", { src: `food/${picture}.svg`, alt: "" }),
      name,
    );
    face.style.transform = `rotateY(${(i * 360) / dishes.length}deg) translateZ(150px)`;
    return face;
  });
  return el("div", { className: "carousel" }, el("div", { className: "drum" }, ...faces));
}

// Genie lives in the tummy: the chat opens only after a rub. Once per sign-in.
const awake = () => Boolean(sessionStorage.getItem("genie"));
function sleeping() {
  const lamp = el(
    "button",
    { className: "call", ariaLabel: "Rub the tummy to call Genie" },
    el("span", { className: "out", textContent: "🧞", ariaHidden: "true" }),
    el("img", { src: "food/stomach.svg", alt: "" }),
    el("span", { className: "hand", textContent: "✋", ariaHidden: "true" }),
  );
  const hint = el("h2", { textContent: "Rub my tummy to call Genie" });
  lamp.onclick = () => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    lamp.disabled = true;
    lamp.classList.add("rubbing");
    hint.textContent = "Ooh, that tickles…";
    setTimeout(() => {
      lamp.classList.add("summon");
      hint.textContent = "Here comes your Genie!";
    }, still ? 0 : 1500);
    setTimeout(() => {
      sessionStorage.setItem("genie", "awake");
      welcome();
      $("#ask").elements.message.focus();
    }, still ? 0 : 3000);
  };
  $("#log").replaceChildren(el("div", { className: "welcome" }, ring(), lamp, hint));
}

// An empty chat invites a first message.
function welcome() {
  $("#chat").classList.toggle("asleep", !awake());
  if (!awake()) return sleeping();
  const ideas = [
    ["🌶️", "Spicy dinner under 300"],
    ["⚡", "Something quick to eat"],
    ["🥞", "A crispy dosa"],
    ["🍮", "Gulab jamun for dessert"],
  ];
  $("#log").replaceChildren(
    el(
      "div",
      { className: "welcome" },
      el("div", { className: "genie-big", textContent: "🧞", ariaHidden: "true" }),
      el("h2", { textContent: "Your wish is my menu." }),
      carousel(),
      el("p", { textContent: "Tell me what you are craving, or tap one:" }),
      el(
        "div",
        { className: "ideas" },
        ...ideas.map(([icon, idea]) =>
          el(
            "button",
            {
              onclick: () => {
                $("#ask").elements.message.value = idea;
                $("#ask").requestSubmit();
              },
            },
            el("span", { textContent: icon, ariaHidden: "true" }),
            idea,
          ),
        ),
      ),
    ),
  );
}

let ordering = []; // the pictures of the dishes on the newest bill
// The server keeps the confirmation id. The page only knows the preview number.
// The second yes is a different, playful action: slide the plate all the way to the tummy.
function askAgain() {
  const old = lastConfirm.parentElement.querySelector(".slide");
  const input = el("input", { type: "range", min: 0, max: 100, value: 0, ariaLabel: "Slide the plate to your tummy to confirm the order" });
  const tummy = el("img", { src: "food/stomach.svg", alt: "" });
  const slide = el(
    "label",
    { className: "slide" },
    el("span", { textContent: "Are you sure? Slide the plate to your tummy!" }),
    el("div", { className: "track" }, input, tummy),
  );
  const number = lastPreview;
  // A tap near the end jumps the slider there, so a slide only counts if it began near the start.
  let start = null;
  input.onpointerdown = (event) => (start = (event.offsetX / input.clientWidth) * 100);
  input.oninput = () => {
    start ??= Number(input.value);
    tummy.style.scale = 1 + input.value / 250;
  };
  input.onchange = () => {
    const slid = start !== null && start <= 30 && input.value >= 95;
    start = null;
    if (sending || !slid) {
      input.value = 0; // let go too early: the plate slides back
      tummy.style.scale = 1;
      return;
    }
    input.disabled = true;
    bubble("user", "Yes, feed me!");
    send("/chat/confirm", { preview: number });
  };
  lastConfirm.hidden = true;
  if (old) old.replaceWith(slide);
  else lastConfirm.after(slide);
  slide.scrollIntoView({ block: "center" });
}

function ticket(bill) {
  lastPreview = bill.preview;
  ordering = bill.items.map((i) => `food/${drawingOf(i.name)}.svg`);
  for (const old of document.querySelectorAll(".ticket button, .ticket input")) old.disabled = true;
  const confirm = el("button", { className: "confirm", textContent: `Confirm order, ${rupees(bill.total)}` });
  lastConfirm = confirm;
  confirm.onclick = () => {
    if (sending) return;
    confirm.disabled = true;
    bubble("user", "Confirm");
    send("/chat/confirm", { preview: bill.preview });
  };
  const node = el(
    "div",
    { className: "ticket" },
    el("h3", { textContent: "Order preview" }),
    el("ul", {}, ...bill.items.map((i) => el("li", {}, el("span", { textContent: `${i.quantity} × ${i.name}` }), el("span", { textContent: rupees(i.unit_price * i.quantity) })))),
    bill.discount && el("p", { className: "saved" }, el("span", { textContent: `Coupon: ${bill.coupon}` }), el("span", { textContent: `−${rupees(bill.discount)}` })),
    el("p", { className: "total" }, el("span", { textContent: "Total" }), el("span", { textContent: rupees(bill.total) })),
    el("p", { textContent: `Deliver to ${bill.delivery_address}, about ${bill.eta_minutes} minutes` }),
    bill.over_budget && el("p", { className: "warn", textContent: `This is ${rupees(bill.total - bill.budget)} over your usual budget of ${rupees(bill.budget)}.` }),
    bill.extra_allergens.length && el("p", { textContent: `Also avoiding for this order: ${bill.extra_allergens.join(", ")}` }),
    bill.needs_second_confirmation && el("p", { className: "warn", textContent: "A big order needs two yeses: press Confirm, then feed your tummy." }),
    confirm,
  );
  $("#log").append(node);
  node.scrollIntoView({ block: "end" });
}

// What each step of the assistant means in everyday words.
const STEPS = {
  search_dishes: "🔍 Searched the kitchens",
  get_menu: "📖 Read the menu",
  view_cart: "👀 Peeked into your tummy",
  add_to_cart: "😋 Added to your tummy",
  set_quantity: "🔢 Changed the quantity",
  remove_from_cart: "🧹 Took a dish out",
  clear_cart: "🧹 Emptied your tummy",
  add_extra_allergy: "🛡️ Noted the allergy",
  preview_order: "🧾 Wrote up your bill",
  track_order: "🛵 Tracked your order",
};

function toolLine({ name, arguments: args, ok, error }) {
  const detail = typeof args === "string" ? args : JSON.stringify(args);
  $("#log").append(
    el("details", { className: ok ? "tool" : "tool failed" }, el("summary", { textContent: ok ? (STEPS[name] ?? name) : `${STEPS[name] ?? name}: ${error}` }), el("code", { textContent: `${name} ${detail}` })),
  );
}

let sending = false;
// Sends a chat request and draws the events as they arrive.
async function send(path, body) {
  if (sending) return;
  sending = true;
  $("#ask .primary").disabled = true;
  const thinking = bubble("genie waiting");
  const lines = ["First whistle…", "Peeking into kitchens…", "Tasting the gravy…", "Counting your rupees…"];
  const words = el("span", { textContent: lines[0] });
  thinking.append(el("img", { className: "cooker", src: "food/cooker.svg", alt: "" }), words);
  let line = 0;
  const cooking = setInterval(() => (words.textContent = lines[++line % lines.length]), 1400);
  let answer;
  let cards; // one set of food cards per reply: a second search replaces the first
  const events = {
    text: ({ text }) => {
      answer ??= bubble("genie");
      answer.textContent += text;
      answer.scrollIntoView({ block: "end" });
    },
    tool: (data) => {
      toolLine(data);
      answer = null;
      loadCart().catch(() => {});
    },
    dishes: (data) => {
      cards?.remove();
      cards = foodCards(data);
    },
    preview: ticket,
    order: () => {
      feast(ordering);
      for (const old of document.querySelectorAll(".ticket button, .ticket input")) old.disabled = true;
    },
    error: ({ message }) => bubble("genie failed", message),
    done: (turn) => {
      // A second confirmation is needed: the same button must work a second time.
      if (turn.outcome === "second_confirmation") askAgain();
      (answer ?? $("#log")).append(el("span", { className: "meter", textContent: turn.models.length ? `${turn.models.at(-1)}, ${turn.prompt_tokens + turn.completion_tokens} tokens, ${(turn.latency_ms / 1000).toFixed(1)} s` : `${(turn.latency_ms / 1000).toFixed(1)} s` }));
    },
  };
  try {
    notice();
    const response = await request("POST", path, body);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const blocks = (buffer + part.value).split("\n\n");
      buffer = blocks.pop();
      for (const block of blocks) {
        const [, event, data] = block.match(/^event: (\w+)\ndata: (.*)$/) ?? [];
        thinking.remove();
        events[event]?.(JSON.parse(data));
      }
    }
  } catch (error) {
    bubble("genie failed", error.message);
    if (path === "/chat/confirm") {
      lastConfirm.disabled = false;
      for (const input of document.querySelectorAll(".slide input")) input.disabled = false;
    }
  }
  thinking.remove();
  clearInterval(cooking);
  sending = false;
  $("#ask .primary").disabled = false;
  attempt(loadCart);
}

// ---- Cart ----
let eaten = 0; // dishes in the tummy last time, to know when to gulp
async function loadCart() {
  const [{ cart }, family] = await Promise.all([api("GET", "/cart"), api("GET", "/family")]);
  const count = cart.items.reduce((sum, i) => sum + i.quantity, 0);
  const tummy = $("#tummy");
  tummy.style.scale = 1 + Math.min(count, 8) * 0.05; // a fuller tummy is a bigger tummy
  if (count > eaten) tummy.animate([{ transform: "none" }, { transform: "scale(1.3, 0.8)" }, { transform: "scale(0.85, 1.2)" }, { transform: "none" }], { duration: 600, delay: 700 });
  eaten = count;
  const change = (method, id, body) => () =>
    attempt(async () => {
      await api(method, `/cart/items/${id}`, body);
      await loadCart();
    });
  if (!cart.items.length) {
    $("#cart").replaceChildren(el("p", { textContent: "Empty and growling. Ask Genie for something to eat." }), budgetRow(cart.budget), eatersRow(family));
    return;
  }
  const review = el("button", { className: "primary", textContent: "Review order" });
  review.onclick = () => attempt(async () => ticket(await api("POST", "/chat/preview")));
  $("#cart").replaceChildren(
    el("p", { className: "from", textContent: cart.restaurant_name }),
    el(
      "ul",
      {},
      ...cart.items.map((i) =>
        el(
          "li",
          {},
          el("span", { textContent: i.name }),
          el("span", { textContent: rupees(i.line_total) }),
          el(
            "div",
            { className: "quantity" },
            el("button", { textContent: "−", ariaLabel: `One less ${i.name}`, onclick: i.quantity > 1 ? change("PUT", i.dish_id, { quantity: i.quantity - 1 }) : change("DELETE", i.dish_id) }),
            el("span", { textContent: i.quantity }),
            el("button", { textContent: "+", ariaLabel: `One more ${i.name}`, onclick: change("PUT", i.dish_id, { quantity: i.quantity + 1 }) }),
            el("button", { className: "quiet", textContent: "Remove", onclick: change("DELETE", i.dish_id) }),
          ),
          i.blocked_reason && el("p", { className: "warn", textContent: "Not safe for your profile. Remove it." }),
        ),
      ),
    ),
    cart.discount ? el("p", { className: "saved" }, el("span", { textContent: `Coupon: ${cart.coupon}` }), el("span", { textContent: `−${rupees(cart.discount)}` })) : "",
    el("p", { className: "total" }, el("span", { textContent: "Total" }), el("span", { textContent: rupees(cart.total) })),
    cart.tries_left ? luckButton(cart.tries_left) : "",
    cart.over_budget ? el("p", { className: "warn", textContent: `Over your usual budget of ${rupees(cart.budget)}.` }) : "",
    eatersRow(family),
    budgetRow(cart.budget),
    review,
  );
}

function luckButton(tries) {
  const button = el("button", { className: "luck", textContent: `🎁 Try your luck (${tries} ${tries === 1 ? "try" : "tries"} left)` });
  button.onclick = () =>
    couponGame({
      spin: () => api("POST", "/offers/spin"),
      grab: () => api("POST", "/offers/grab"),
      closed: () => {
        // An open bill has the old total, so it can no longer be confirmed.
        for (const old of document.querySelectorAll(".ticket button, .ticket input")) old.disabled = true;
        attempt(loadCart);
      },
    });
  return button;
}

// The saved budget, changed by the user's own click. The AI has no tool for this.
function budgetRow(budget) {
  const input = el("input", { type: "number", min: 1, max: 1000000, value: budget ?? "", ariaLabel: "Budget per order in rupees", placeholder: "No limit" });
  const form = el("form", { className: "budget" }, el("label", { textContent: "Budget per order ₹" }), input, el("button", { textContent: "Save" }));
  form.onsubmit = (event) => {
    event.preventDefault();
    attempt(async () => {
      await api("PUT", "/me", { default_budget: input.value ? Number(input.value) : null });
      await loadCart();
      $("#cart").append(el("p", { role: "status", textContent: "Budget saved." }));
    });
  };
  return form;
}

// ---- The Big Plate: the family tree and who is eating ----
const FACES = { me: "🙂", parent: "🧓", partner: "💞", sibling: "🧑", child: "🧒", friend: "🤝" };

// Adds or removes one person from the group order, then redraws.
async function toggleEater(family, id) {
  const now = family.eaters ?? pending;
  pending = now.includes(id) ? now.filter((e) => e !== id) : [...now, id];
  // Until someone from the tree is picked there is no group, so "me" is only remembered here.
  drawTree(await api("PUT", "/family/eaters", { eaters: pending }));
}
let pending = ["me"];

function drawTree(family) {
  const person = (id, face, name, note) => {
    const pick = el(
      "button",
      { className: "person", ariaPressed: String((family.eaters ?? pending).includes(id)) },
      el("span", { className: "face", textContent: face, ariaHidden: "true" }),
      el("strong", { textContent: name }),
      el("small", { textContent: note }),
    );
    pick.onclick = () => attempt(() => toggleEater(family, id));
    if (id === "me") return el("div", { className: "leaf" }, pick);
    const remove = el("button", { className: "quiet", textContent: "Remove", ariaLabel: `Remove ${name}` });
    remove.onclick = () => attempt(async () => drawTree(await api("DELETE", `/family/${id}`)));
    return el("div", { className: "leaf" }, pick, remove);
  };
  const rows = [["parent"], ["me", "partner", "sibling"], ["child"], ["friend"]].map((relations) => [
    ...(relations.includes("me") ? [person("me", FACES.me, "Me", "from your profile")] : []),
    ...family.members
      .filter((m) => relations.includes(m.relation))
      .map((m) => person(m.id, FACES[m.relation], m.name, [m.diet, ...m.allergens.map((a) => `no ${a}`)].join(", "))),
  ]);
  $("#tree").replaceChildren(...rows.filter((row) => row.length).map((row) => el("div", { className: "branch" }, ...row)));
  $("#premium").checked = family.premium;
  const start = $("#start-dawat");
  start.disabled = !family.eaters;
  start.textContent = family.eaters ? `Order for these ${family.eaters.length}` : "Tap someone in your tree to start";
}

$("#premium").onchange = (event) => attempt(async () => drawTree(await api("PUT", "/family/premium", { premium: event.target.checked })));
$("#member").onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => {
    const data = new FormData(event.target);
    drawTree(await api("POST", "/family", { ...Object.fromEntries(data), allergens: data.getAll("allergens") }));
    event.target.reset();
    burst();
  });
};

$("#start-dawat").onclick = () => show("chat");

// Under the tummy: the running group order, or an invitation to start one.
function eatersRow(family) {
  const open = el("button", { className: "nudge", onclick: () => show("dawat") });
  if (!family.eaters) {
    open.textContent = "👨‍👩‍👧 Feeding more than you? Set up The Big Plate: 3 or more get 5% off";
    return open;
  }
  const names = family.eaters.map((id) => (id === "me" ? "you" : family.members.find((m) => m.id === id).name));
  open.textContent = "Change people";
  const end = el("button", { className: "quiet", textContent: "Leave The Big Plate, order just for me", onclick: () => attempt(endGroup) });
  return el("div", { className: "eaters" }, el("p", { textContent: `Big Plate order for ${names.join(", ")}` }), open, end);
}

// Back to ordering alone. A bill made for the group can no longer be confirmed.
async function endGroup() {
  const family = await api("GET", "/family");
  pending = ["me"];
  if (!family.eaters) return;
  await api("PUT", "/family/eaters", { eaters: [] });
  for (const old of document.querySelectorAll(".ticket button")) old.disabled = true;
  await loadCart();
}

// ---- Orders ----
const STATUS = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Preparing", OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", CANCELLED: "Cancelled" };
let orderTimer;
async function loadOrders() {
  clearTimeout(orderTimer);
  const { orders } = await api("GET", "/orders");
  const details = await Promise.all(orders.map((o) => api("GET", `/orders/${o.id}`)));
  const cards = details.map((order) => {
    const cancel = ["PLACED", "ACCEPTED", "PREPARING"].includes(order.status) && el("button", { textContent: "Cancel order" });
    if (cancel) {
      cancel.onclick = () => {
        if (window.confirm("Cancel this order?")) attempt(async () => (await api("POST", `/orders/${order.id}/cancel`), loadOrders()));
      };
    }
    return el(
      "article",
      {},
      el("h3", { textContent: STATUS[order.status] }),
      el("p", { textContent: `${order.items.map((i) => `${i.quantity} × ${i.dish_name}`).join(", ")}. ${rupees(order.total)}, about ${order.eta_minutes} minutes.` }),
      el("ol", {}, ...order.events.map((e) => el("li", { textContent: `${STATUS[e.status]} at ${new Date(e.at).toLocaleTimeString()}` }))),
      cancel,
    );
  });
  $("#order-list").replaceChildren(...(cards.length ? cards : [el("p", { textContent: "No orders yet." })]));
  // Keep the status fresh while this screen is open.
  orderTimer = setTimeout(() => !$("#orders").hidden && attempt(loadOrders), 10_000);
}

// ---- Buttons and forms ----
// The Chat tab is ordering for yourself, so it ends a group order.
for (const button of document.querySelectorAll("nav [data-view]")) {
  button.onclick = () => {
    show(button.dataset.view);
    if (button.dataset.view === "chat") attempt(endGroup);
  };
}
$("#logout").onclick = signOut;
for (const mode of ["login", "signup"]) {
  $(`#show-${mode}`).onclick = () => {
    for (const other of ["login", "signup"]) {
      $(`#${other}`).hidden = other !== mode;
      $(`#show-${other}`).ariaPressed = other === mode;
    }
  };
}
$("#login").onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => signIn((await api("POST", "/auth/login", Object.fromEntries(new FormData(event.target)))).token));
};
$("#signup").onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => signIn((await api("POST", "/auth/signup", profileFrom(event.target))).token));
};
$("#profile-form").onsubmit = (event) => {
  event.preventDefault();
  attempt(async () => {
    const profile = profileFrom(event.target);
    // A new city: forget the old map point, so delivery time uses the new city's centre.
    await api("PUT", "/me", { ...profile, ...(profile.city !== savedCity && { lat: null, lng: null }) });
    savedCity = profile.city;
    notice("Profile saved.");
  });
};
$("#ask").onsubmit = (event) => {
  event.preventDefault();
  const input = event.target.elements.message;
  const message = input.value.trim();
  if (!message || sending) return;
  input.value = "";
  $(".welcome")?.remove();
  bubble("user", message);
  send("/chat", { message, ...(food && { food }) });
};
// Veg or Non-veg: off by default, press again to switch off.
let food = null;
for (const button of document.querySelectorAll("[data-food]")) {
  button.onclick = () =>
    attempt(async () => {
      const next = food === button.dataset.food ? null : button.dataset.food;
      // Non-veg food is blocked for other diets, so it needs the profile changed. That is the user's call.
      if (next === "nonveg") {
        const me = await api("GET", "/me");
        if (me.diet !== "nonveg") {
          if (!window.confirm("Your profile does not allow non-veg food. Change your diet to Non-vegetarian?")) return;
          await api("PUT", "/me", { diet: "nonveg" });
          await loadCart();
        }
      }
      food = next;
      for (const other of document.querySelectorAll("[data-food]")) other.ariaPressed = String(other.dataset.food === food);
      // Cards already on screen follow the switch. New results are filtered by the server, which
      // still shows veg food when something (a paratha, a sweet) has no non-veg form.
      for (const card of document.querySelectorAll(".food")) card.hidden = food !== null && (food === "veg") !== card.classList.contains("veg");
    });
}
$("#new-chat").onclick = () =>
  attempt(async () => {
    await api("DELETE", "/chat");
    welcome();
  });

welcome();
show(token ? "chat" : "auth");

// Colours: each press moves to the next set, and the choice is remembered in this browser.
const THEMES = ["", "berry", "spice"];
let theme = localStorage.getItem("theme") ?? "";
document.documentElement.dataset.theme = theme;
$("#theme").onclick = () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  localStorage.setItem("theme", theme);
  document.documentElement.dataset.theme = theme;
};

$("#auth .lead").after(ring());
