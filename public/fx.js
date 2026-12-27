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

// ---- Login: a hungry stomach built from dots that scatter and come home ----
function swarm(canvas) {
  const ctx = canvas.getContext("2d");
  const size = canvas.width;
  const image = picture("food/stomach.svg");
  image.onload = () => {
    ctx.drawImage(image, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    const dots = [];
    for (let y = 0; y < size; y += 4) {
      for (let x = 0; x < size; x += 4) {
        const i = (y * size + x) * 4;
        if (data[i + 3] > 128) dots.push({ hx: x, hy: y, x: random(-size, size * 2), y: random(-size, size * 2), vx: 0, vy: 0, color: `rgb(${data[i]} ${data[i + 1]} ${data[i + 2]})` });
      }
    }
    const draw = (time = 0) => {
      // Nothing to do while the login page is hidden.
      const box = canvas.getBoundingClientRect();
      if (box.width) {
        ctx.clearRect(0, 0, size, size);
        const px = ((pointer.x - box.left) * size) / box.width;
        const py = ((pointer.y - box.top) * size) / box.height;
        const growl = 1 + Math.max(0, Math.sin(time / 600)) ** 6 * 0.05; // a little tummy rumble
        for (const d of dots) {
          const dx = d.x - px;
          const dy = d.y - py;
          const far = Math.hypot(dx, dy) || 1;
          if (far < 50) Object.assign(d, { vx: d.vx + (dx / far) * 3, vy: d.vy + (dy / far) * 3 });
          d.vx = (d.vx + (size / 2 + (d.hx - size / 2) * growl - d.x) * 0.02) * 0.86;
          d.vy = (d.vy + (size / 2 + (d.hy - size / 2) * growl - d.y) * 0.02) * 0.86;
          d.x = still ? d.hx : d.x + d.vx;
          d.y = still ? d.hy : d.y + d.vy;
          ctx.fillStyle = d.color;
          ctx.fillRect(d.x, d.y, 3.2, 3.2);
        }
      }
      if (!still) requestAnimationFrame(draw);
    };
    draw();
  };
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
    make("dish", make("chef", "👨‍🍳"), make("plate", picture("food/stomach.svg"), make("lid")), make("greeting", "Dinner is served. What is your tummy asking for?")),
    make("door left", make("window")),
    make("door right", make("window")),
    make("sign", "Genie's Kitchen"),
  );
  scene.onclick = () => scene.remove(); // a tap skips it
  document.body.append(scene);
  setTimeout(() => scene.remove(), 4200);
}

sky(document.querySelector("#sky"));
swarm(document.querySelector("#tummy"));
