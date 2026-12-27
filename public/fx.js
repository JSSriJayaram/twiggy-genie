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
  // A click shoves nearby ingredients, which fly off and slow down.
  addEventListener("pointerdown", (e) => {
    for (const p of [...sparks, ...spices]) {
      const far = Math.hypot(p.x - e.clientX, p.y - e.clientY) || 1;
      if (far < 220) Object.assign(p, { vx: ((p.x - e.clientX) / far) * (220 - far) * 0.12, vy: ((p.y - e.clientY) / far) * (220 - far) * 0.12 });
    }
  });
  const draw = (time = 0) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of [...sparks, ...spices]) {
      p.y -= p.speed;
      if (p.vx) {
        Object.assign(p, { x: p.x + p.vx, y: p.y + p.vy, vx: p.vx * 0.94, vy: p.vy * 0.94 });
        if (p.x < 0 || p.x > canvas.width) p.vx *= -1; // bounce off the sides
      }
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
  // The genie effect: the picture narrows to a wisp and is sucked into the tummy.
  copy.animate(
    [
      { transform: "none", clipPath: "polygon(0 0, 100% 0, 100% 100%, 0 100%)" },
      { transform: `translate(${x * 0.3}px, ${y * 0.3}px) scale(0.8)`, clipPath: "polygon(0 0, 100% 0, 58% 100%, 42% 100%)" },
      { transform: `translate(${x}px, ${y}px) scale(0.1)`, clipPath: "polygon(45% 0, 55% 0, 51% 100%, 49% 100%)" },
    ],
    { duration: 850, easing: "cubic-bezier(.5,0,.8,.4)" },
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
    for (let x = 0; x < 320; x += 6) bits.push({ x, y, ox: 0, oy: 0, vx: 0, vy: 0, gone: false, color: ["#ffb81c", "#ffd36b", "#e0473a", "#ff8a3d"][Math.floor(random(0, 4))] });
  }
  let round; // the offer on screen: when it started, how long it lasts
  let frame;
  let cleared = 0; // the share of the cover the user has brushed away
  // Only the user's finger or mouse breaks up the cover.
  const brush = (e) => {
    if (!round) return;
    const area = canvas.getBoundingClientRect();
    const px = ((e.clientX - area.left) * 320) / area.width;
    const py = ((e.clientY - area.top) * 180) / area.height;
    for (const b of bits) {
      const far = Math.hypot(b.x - px, b.y - py);
      if (!b.gone && far < 28) Object.assign(b, { gone: true, vx: ((b.x - px) / (far || 1)) * random(2, 6), vy: ((b.y - py) / (far || 1)) * random(2, 6) - 2 });
    }
    cleared = bits.filter((b) => b.gone).length / bits.length;
  };
  canvas.addEventListener("pointermove", brush);
  canvas.addEventListener("pointerdown", brush);
  const end = (message, more) => {
    round = null;
    note.textContent = message;
    take.hidden = true;
    again.hidden = !more;
  };
  const draw = (now) => {
    ctx.clearRect(0, 0, 320, 180);
    if (round && !round.kept) {
      round.from ??= now;
      const left = round.seconds - (now - round.from) / 1000;
      // The grab button works only once enough is brushed away to read the offer.
      take.disabled = cleared < 0.35;
      if (round.final) note.textContent = cleared < 0.35 ? "Final try: brush the sparks to see your coupon." : "Final try: this one is yours.";
      else note.textContent = `Brush the sparks away and grab it: ${Math.ceil(Math.max(0, left))}s`;
      if (!round.final && left <= 0) end(round.more ? `Gone! ${round.more} ${round.more === 1 ? "try" : "tries"} left.` : "Gone!", round.more > 0);
    }
    for (const b of bits) {
      if (round && b.gone) {
        b.vy += 0.15;
        b.ox += b.vx;
        b.oy += b.vy;
      } else {
        // No offer on screen: the cover gathers again.
        b.ox *= 0.85;
        b.oy *= 0.85;
      }
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x + b.ox, b.y + b.oy, 6.5, 6.5);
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
    cleared = 0;
    for (const b of bits) b.gone = false;
    try {
      const got = await spin();
      offer.textContent = got.label;
      take.hidden = got.final;
      take.disabled = true;
      round = { seconds: got.seconds, final: got.final, more: got.tries_left };
    } catch (error) {
      end(error.message, false);
    }
  };
  take.onclick = async () => {
    try {
      const won = await grab();
      end(`Got it! ${won.label} comes off this order.`, false);
      offer.textContent = won.label;
      round = { kept: true };
      for (const b of bits) if (!b.gone) Object.assign(b, { gone: true, vx: random(-4, 4), vy: random(-6, 1) });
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
