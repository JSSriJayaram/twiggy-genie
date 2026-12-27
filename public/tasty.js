// Appetizing extras for the main page: a turning ring of steaming dishes, and food that shows through under the pointer.
const DISHES = ["curry", "dosa", "rice", "noodles", "bread", "roll", "sweet", "drink"];

/** The 3D carousel. It is decoration, so screen readers skip it. */
export function ring() {
  const plates = DISHES.map((name) => {
    const plate = document.createElement("span");
    plate.append(Object.assign(document.createElement("img"), { src: `food/${name}.svg`, alt: "" }));
    return plate;
  });
  const wheel = Object.assign(document.createElement("div"), { className: "wheel" });
  wheel.append(...plates);
  const stage = Object.assign(document.createElement("div"), { className: "ring", ariaHidden: "true" });
  stage.append(wheel);
  return stage;
}

// The pointer is a torch: the hidden layer of food is visible only around it.
const hidden = Object.assign(document.createElement("div"), { id: "reveal", ariaHidden: "true" });
hidden.append(...Array.from({ length: 160 }, (_, i) => Object.assign(document.createElement("img"), { src: `food/${DISHES[(i * 3) % DISHES.length]}.svg`, alt: "" })));
document.body.append(hidden);
addEventListener("pointermove", ({ clientX, clientY }) => {
  hidden.style.setProperty("--x", `${clientX}px`);
  hidden.style.setProperty("--y", `${clientY}px`);
});
