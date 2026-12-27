// Moving pictures only: nothing here reads or changes the user's data.
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const pointer = { x: -999, y: -999 };
addEventListener("pointermove", (e) => Object.assign(pointer, { x: e.clientX, y: e.clientY }));
const random = (from, to) => from + Math.random() * (to - from);
const picture = (src) => Object.assign(new Image(), { src });

// ---- Background: spices and sparks rising like steam from a night kitchen ----
function sky(canvas) {
  const ctx = canvas.getContext("2d");
  const resize = () => Object.assign(canvas, { width: innerWidth, height: innerHeight });
  addEventListener("resize", resize);
  resize();
  const spark = () => ({ x: random(0, innerWidth), y: random(0, innerHeight), size: random(1, 3.5), speed: random(0.15, 0.7), sway: random(0, 6), color: ["#ffb81c", "#e0473a", "#5fbf77", "#fff1d6"][Math.floor(random(0, 4))] });
  const sparks = Array.from({ length: Math.min(140, innerWidth / 8) }, spark);
  const spices = ["🌶️", "🧄", "🍅", "🌿", "🍋", "🧅"].flatMap((icon) => [1, 2].map(() => ({ ...spark(), icon, size: random(16, 30), turn: random(0, 6) })));
  const draw = (time = 0) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of [...sparks, ...spices]) {
      p.y -= p.speed;
      p.x += Math.sin(time / 1400 + p.sway) * 0.3;
      // The pointer pushes nearby things away.
      const dx = p.x - pointer.x;
      const dy = p.y - pointer.y;
      const near = 1 - Math.hypot(dx, dy) / 110;
      if (near > 0) Object.assign(p, { x: p.x + dx * near * 0.08, y: p.y + dy * near * 0.08 });
      if (p.y < -30) Object.assign(p, { y: canvas.height + 30, x: random(0, canvas.width) });
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = p.color;
      if (p.icon) {
        ctx.globalAlpha = 0.28;
        ctx.rotate(p.turn + time / 4000);
        ctx.font = `${p.size}px sans-serif`;
        ctx.fillText(p.icon, 0, 0);
      } else {
        ctx.globalAlpha = 0.35 + 0.3 * Math.sin(time / 500 + p.sway);
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (!still) requestAnimationFrame(draw);
  };
  draw();
}

// ---- Login: the name, built from dots that scatter and come home ----
function swarm(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const paint = ctx.createLinearGradient(0, 0, width, 0);
  paint.addColorStop(0, "#ffd36b");
  paint.addColorStop(1, "#ff6a52");
  Object.assign(ctx, { font: "800 76px 'Avenir Next', 'Segoe UI', sans-serif", textAlign: "center", textBaseline: "middle", fillStyle: paint });
  ctx.fillText("Twiggy Genie", width / 2, height / 2, width - 20);
  const { data } = ctx.getImageData(0, 0, width, height);
  const dots = [];
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x < width; x += 3) {
      const i = (y * width + x) * 4;
      if (data[i + 3] > 128) dots.push({ hx: x, hy: y, x: random(0, width), y: random(-height, height * 2), vx: 0, vy: 0, color: `rgb(${data[i]} ${data[i + 1]} ${data[i + 2]})` });
    }
  }
  const draw = (time = 0) => {
    // Nothing to do while the login page is hidden.
    const box = canvas.getBoundingClientRect();
    if (box.width) {
      ctx.clearRect(0, 0, width, height);
      const px = ((pointer.x - box.left) * width) / box.width;
      const py = ((pointer.y - box.top) * height) / box.height;
      for (const d of dots) {
        const far = Math.hypot(d.x - px, d.y - py) || 1;
        if (far < 45) Object.assign(d, { vx: d.vx + ((d.x - px) / far) * 3, vy: d.vy + ((d.y - py) / far) * 3 });
        d.vx = (d.vx + (d.hx - d.x) * 0.02) * 0.86;
        d.vy = (d.vy + (d.hy + Math.sin(time / 500 + d.hx / 40) * 2 - d.y) * 0.02) * 0.86;
        d.x = still ? d.hx : d.x + d.vx;
        d.y = still ? d.hy : d.y + d.vy;
        ctx.fillStyle = d.color;
        ctx.fillRect(d.x, d.y, 2.6, 2.6);
      }
    }
    if (!still) requestAnimationFrame(draw);
  };
  draw();
}

// ---- A dish picture flies from its card into the tummy ----
export function fly(picture, target) {
  if (still) return;
  const from = picture.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const copy = picture.cloneNode();
  copy.className = "flying";
  Object.assign(copy.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px` });
  document.body.append(copy);
  const x = to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  copy.animate(
    [{ transform: "none" }, { transform: `translate(${x / 2}px, ${y / 2 - 140}px) scale(0.7) rotate(180deg)` }, { transform: `translate(${x}px, ${y}px) scale(0.1) rotate(360deg)` }],
    { duration: 800, easing: "ease-in" },
  ).onfinish = () => copy.remove();
}

// ---- After an order: the tummy sits at the dining table, is served, and licks its lips ----
export function feast(dishes) {
  if (still) return burst();
  const make = (className, ...children) => {
    const node = Object.assign(document.createElement("div"), { className });
    node.append(...children);
    return node;
  };
  const scene = make(
    "feast",
    make("caption", "Order placed! Your tummy is waiting at the table."),
    make(
      "dining",
      make("diner", picture("food/stomach.svg"), make("tongue")),
      make("cutlery left", "🍴"),
      make("cutlery right", "🥄"),
      make("tabletop"),
      make("served", ...dishes.slice(0, 3).map((src) => make("serving", picture(src)))),
      make("waiter", "🤵"),
    ),
    make("caption yum", "Yummm!"),
  );
  scene.onclick = () => scene.remove(); // a tap skips it
  document.body.append(scene);
  setTimeout(() => scene.remove(), 5500);
  setTimeout(burst, 2600);
}

// ---- A burst of food confetti, for a placed order or a grabbed coupon ----
export function burst() {
  if (still) return;
  for (let i = 0; i < 70; i++) {
    const bit = Object.assign(document.createElement("span"), { className: "bit", textContent: ["🎉", "🌶️", "🍛", "✨", "🍩", "🥳"][i % 6] });
    document.body.append(bit);
    bit.animate(
      [{ transform: "translate(0, 0)", opacity: 1 }, { transform: `translate(${random(-50, 50)}vw, ${random(-60, 45)}vh) rotate(${random(-500, 500)}deg)`, opacity: 0 }],
      { duration: random(1100, 2200), easing: "cubic-bezier(.15,.7,.3,1)" },
    ).onfinish = () => bit.remove();
  }
}

// ---- The coupon game: particles part to show an offer, then close over it again ----
// spin and grab ask the server, which owns the offer, the clock and the number of tries.
export function couponGame({ spin, grab, closed }) {
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const overlay = make("div", "game");
  const box = make("div", "prize");
  const title = make("h2", "", "Lucky coupon");
  const stage = make("div", "stage");
  const offer = make("p", "offer");
  const canvas = make("canvas", "cover");
  const note = make("p", "note");
  note.setAttribute("role", "status");
  const take = make("button", "confirm", "Grab it!");
  const again = make("button", "add", "Try for a better one");
  const close = make("button", "quiet", "Close");
  stage.append(offer, canvas);
  box.append(title, stage, note, take, again, close);
  overlay.append(box);
  document.body.append(overlay);

  Object.assign(canvas, { width: 320, height: 180 });
  const ctx = canvas.getContext("2d");
  const bits = [];
  for (let y = 0; y < 180; y += 6) {
    for (let x = 0; x < 320; x += 6) {
      const away = Math.atan2(y - 90, x - 160) + random(-0.5, 0.5);
      bits.push({ x, y, dx: Math.cos(away) * random(150, 330), dy: Math.sin(away) * random(120, 260), spin: random(0, 6), color: ["#ffb81c", "#ffd36b", "#e0473a", "#ff8a3d"][Math.floor(random(0, 4))] });
    }
  }
  let round; // the offer on screen: when it started, how long it lasts
  let frame;
  const end = (message, more) => {
    round = null;
    note.textContent = message;
    take.hidden = true;
    again.hidden = !more;
  };
  const draw = (now) => {
    ctx.clearRect(0, 0, 320, 180);
    let open = 0; // 0 = covered, 1 = fully open
    if (round) {
      round.from ??= now;
      const passed = (now - round.from) / 1000;
      const left = round.seconds - passed;
      open = Math.max(0, Math.min(1, passed / 0.9, left / 2));
      if (!round.final) note.textContent = `Grab it before the sparks close: ${Math.ceil(Math.max(0, left))}s`;
      if (left <= 0) end(round.final ? note.textContent : round.more ? `Gone! ${round.more} ${round.more === 1 ? "try" : "tries"} left.` : "Gone!", !round.final && round.more > 0);
    }
    for (const b of bits) {
      const wobble = Math.sin(now / 300 + b.spin) * 2;
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x + b.dx * open + wobble, b.y + b.dy * open + wobble, 6.5, 6.5);
    }
    frame = requestAnimationFrame(draw);
  };
  const shut = () => {
    cancelAnimationFrame(frame);
    overlay.remove();
    closed();
  };
  const next = async () => {
    offer.textContent = "";
    again.hidden = true;
    note.textContent = "Shuffling…";
    try {
      const got = await spin();
      offer.textContent = got.label;
      take.hidden = got.final;
      round = { seconds: got.seconds, final: got.final, more: got.tries_left };
      if (got.final) {
        note.textContent = "Final try: this one is yours.";
        burst();
      }
    } catch (error) {
      end(error.message, false);
    }
  };
  take.onclick = async () => {
    try {
      const won = await grab();
      end(`Got it! ${won.label} comes off this order.`, false);
      offer.textContent = won.label;
      round = { seconds: 9999, final: true, more: 0, from: performance.now() - 2000 };
      burst();
    } catch (error) {
      end(error.message, true);
    }
  };
  again.onclick = next;
  close.onclick = shut;
  frame = requestAnimationFrame(draw);
  next();
}

// ---- After signing in: the kitchen doors open, then the chef lifts the lid ----
export function entrance() {
  if (still) return;
  const make = (className, ...children) => {
    const node = Object.assign(document.createElement("div"), { className });
    node.append(...children);
    return node;
  };
  const scene = make(
    "entrance",
    make("dish", make("chef", "👨‍🍳"), make("plate", picture("food/curry.svg"), make("lid")), make("greeting", "Dinner is served. What are you craving?")),
    make("door left", make("window")),
    make("door right", make("window")),
    make("sign", "Genie's Kitchen"),
  );
  scene.onclick = () => scene.remove(); // a tap skips it
  document.body.append(scene);
  setTimeout(() => scene.remove(), 4200);
}

sky(document.querySelector("#sky"));
swarm(document.querySelector("#name"));
