// Understands a food search such as "spicy dinner" or "crispy parotha" and ranks the dishes for it.
// Words are kept in a trie, so a half-typed or misspelt word still finds the right one.

type Node = { next: Map<string, Node>; word?: string };

export class Trie {
  private root: Node = { next: new Map() };

  add(word: string) {
    let node = this.root;
    for (const letter of word) {
      if (!node.next.has(letter)) node.next.set(letter, { next: new Map() });
      node = node.next.get(letter)!;
    }
    node.word = word;
  }

  /**
   * The words closest to what was typed: itself, else words starting with it, else words within
   * one or two wrong letters (edit distance, one row of the table per step down the trie).
   */
  find(typed: string): string[] {
    let node: Node | undefined = this.root;
    for (const letter of typed) node = node?.next.get(letter);
    if (node?.word) return [node.word];
    if (node && typed.length >= 3) return wordsUnder(node);

    let best = typed.length >= 7 ? 2 : typed.length >= 4 ? 1 : 0; // short words must be exact
    let found: string[] = [];
    const walk = (at: Node, letter: string, above: number[]) => {
      const row = [above[0]! + 1];
      for (let i = 1; i <= typed.length; i++) {
        row.push(Math.min(row[i - 1]! + 1, above[i]! + 1, above[i - 1]! + (typed[i - 1] === letter ? 0 : 1)));
      }
      const distance = row[typed.length]!;
      if (at.word && distance > 0 && distance <= best) {
        if (distance < best) found = [];
        best = distance;
        found.push(at.word);
      }
      // Stop early: no longer word down here can be close enough.
      if (Math.min(...row) <= best) for (const [next, child] of at.next) walk(child, next, row);
    };
    const firstRow = Array.from({ length: typed.length + 1 }, (_, i) => i);
    for (const [letter, child] of this.root.next) walk(child, letter, firstRow);
    return found;
  }
}

const wordsUnder = (node: Node): string[] => [...(node.word ? [node.word] : []), ...[...node.next.values()].flatMap(wordsUnder)];

// The data does not say which course a dish is, so its name does.
const SWEET = /gulab jamun|rasmalai|fruit custard|chocolate brownie|peanut chikki/;
const SNACK = /vada|pani puri|bhel|dabeli|chaat|kathi roll/;
const BREAKFAST = /dosa|idli|upma|vada|paratha|poha/;
export const isSweet = (dish: string) => SWEET.test(dish.toLowerCase());
const courseOf = (dish: string) => (SWEET.test(dish) ? "sweet" : SNACK.test(dish) ? "snack" : "meal");

// Words that say what kind of thing is wanted, not the name of a dish.
const WANTS: Record<string, string> = {
  sweet: "sweet", sweets: "sweet", dessert: "sweet", desserts: "sweet",
  dinner: "meal", lunch: "meal", meal: "meal", meals: "meal",
  snack: "snack", snacks: "snack", breakfast: "breakfast",
  curry: "curry", curries: "curry", spicy: "spicy", hot: "spicy", quick: "quick", fast: "quick", cheap: "cheap",
};
const IGNORE = new Set(
  "a an the i want need get me some something for to eat of with in under below less than rs rupees food dish dishes item items crispy tasty good veg non nonveg please today tonight now vegetarian jain light gluten dairy free without friendly two three four five people person office party family group bowl healthy hungry comfort best order can you am what eat".split(" "),
);
const CURRY = /curry|butter chicken|rogan josh|chettinad|kadai|butter masala|dal makhani|chole|manchurian|chilli paneer/;
const wordsIn = (text: string) => text.toLowerCase().match(/[a-z]+/g) ?? [];

export type Searchable = { name: string; cuisine: string; dish_name: string; spice_level: number };

/** The dishes that answer the search, best first, and how to order them. */
export function searchDishes<T extends Searchable>(rows: T[], query: string): { rows: T[]; quick: boolean; cheap: boolean } {
  const typed = wordsIn(query.replace(/chow ?mein/gi, "noodles"));
  const wants = new Set(typed.map((w) => WANTS[w]).filter(Boolean));
  const names = typed.filter((w) => !WANTS[w] && !IGNORE.has(w));
  const result = (found: T[]) => ({ rows: found, quick: wants.has("quick"), cheap: wants.has("cheap") });

  // A whole restaurant name, such as "sweet corner", beats the meaning of its words.
  const place = typed.length > 1 ? rows.filter((r) => r.name.toLowerCase().includes(typed.join(" "))) : [];
  if (place.length) return result(place);

  // Inverted index: each word points to the rows that have it. Dish names and places are kept apart.
  const trie = new Trie();
  const inDish = new Map<string, Set<T>>();
  const inPlace = new Map<string, Set<T>>();
  for (const row of rows) {
    for (const [index, text] of [[inDish, row.dish_name], [inPlace, `${row.name} ${row.cuisine}`]] as const) {
      for (const word of wordsIn(text)) {
        trie.add(word);
        if (!index.has(word)) index.set(word, new Set());
        index.get(word)!.add(row);
      }
    }
  }
  // Every typed word must be found. Dish names first, so "biryani" is not the sweets of "Biryani Express".
  const having = (index: Map<string, Set<T>>) => {
    const sets = names.map((name) => new Set(trie.find(name).flatMap((word) => [...(index.get(word) ?? [])])));
    return rows.filter((row) => sets.every((set) => set.has(row)));
  };
  let found = names.length ? having(inDish) : rows;
  if (names.length && !found.length) found = having(inPlace);

  const course = (row: T) => courseOf(row.dish_name.toLowerCase());
  if (wants.has("curry")) found = found.filter((r) => CURRY.test(r.dish_name.toLowerCase()));
  if (wants.has("sweet")) found = found.filter((r) => course(r) === "sweet");
  if (wants.has("meal")) found = found.filter((r) => course(r) === "meal");
  if (wants.has("snack")) found = found.filter((r) => course(r) === "snack");
  if (wants.has("breakfast")) found = found.filter((r) => BREAKFAST.test(r.dish_name.toLowerCase()));
  if (wants.has("spicy")) found = found.filter((r) => r.spice_level >= 3 && course(r) !== "sweet");
  return result(found);
}
