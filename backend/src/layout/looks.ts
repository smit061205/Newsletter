// The paper's style (the developer, 6 Dec; the default since 8 Dec, Settings' colourBoxes switch
// turns it off for plain pages): a little colour on each
// page -- one or two of its lesser stories on a soft background, one or two framed in a deeper
// colour, and a sub-heading or two on a coloured ground: under the headline, or moved into the
// text as a box at the top of its first two columns or in their middle. Never on the page's
// lead or its big stories (a background or a frame), nor the editor's column (it has its own).
// Each paper and each copy its own choice (its seed), the same each time the page's stories are
// measured, so the planner sees every story at the size it prints (module.ts sets the text in
// from the box's edge).
import type { Arrange, Look, Story } from "../store.ts";

/** Soft backgrounds, each with the deeper colour of its line: cream, light blue, light pink, light green. */
export const PALETTE = [
  { soft: "#f7ebc6", deep: "#b07f1c" },
  { soft: "#dceaf7", deep: "#2f6aa6" },
  { soft: "#f9dde5", deep: "#b03d63" },
  { soft: "#dcefd8", deep: "#3f8a45" },
];

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** A story without its look. */
export const plain = (s: Story): Story => {
  if (!s.look) return s;
  const { look: _, ...rest } = s;
  return rest;
};

/** The page's stories (lead first) with their looks: `ranks` as the page sets them (1 = lead).
 * `everyFrame` (a trial, the developer, 7 Dec): every story framed, the lead and the big ones too,
 * one on a background in its deeper colour. */
export function dress(page: number, stories: Story[], ranks: number[], seed: number, everyFrame = false): Story[] {
  const roll = (what: string) => hash(`${seed}|${page}|${what}`);
  const bare = stories.map(plain);
  const looks = new Map<string, Look>();
  // the page's colours in its own order, each used once before any comes again
  const colours = [...PALETTE].sort((a, b) => roll(a.soft) - roll(b.soft));
  let c = 0;
  const next = () => colours[c++ % colours.length];
  // a background or a frame: the lesser stories only (not the lead, nor a big story)
  // (a customer's article whose sub-heading has its own place in this copy keeps it: no background over it, 9 Dec)
  const placed = (s: Story) => !!s.arrange?.deck && s.arrange.deck !== "under";
  const lesser = bare.filter((s, i) => i > 0 && ranks[i] >= 3 && !s.editorsColumn && !placed(s)).sort((a, b) => roll(a.id) - roll(b.id));
  const tints = Math.min(lesser.length, 1 + (roll("tints") % 2));
  const frames = Math.min(lesser.length - tints, lesser.length >= 5 ? 1 + (roll("frames") % 2) : 1);
  for (const s of lesser.slice(0, tints)) looks.set(s.id, { tint: next().soft });
  if (everyFrame) {
    for (const s of bare) {
      if (s.editorsColumn) continue;
      const tint = looks.get(s.id)?.tint;
      looks.set(s.id, tint ? { tint, border: PALETTE.find((p) => p.soft === tint)!.deep } : { border: next().deep });
    }
  } else for (const s of lesser.slice(tints, tints + frames)) looks.set(s.id, { border: next().deep });
  // a sub-heading or two on its ground, each page's in different places (not the lead's, nor
  // one on a background: its ground wouldn't show)
  const decked = bare.filter((s, i) => i > 0 && !s.editorsColumn && s.deck.trim() && !looks.get(s.id)?.tint && !s.arrange?.deck)
    .sort((a, b) => roll(`d${a.id}`) - roll(`d${b.id}`));
  const places = ["band", "top", "middle"] as const;
  const first = roll("places") % places.length;
  decked.slice(0, 1 + (roll("decks") % 2)).forEach((s, k) => {
    const col = next();
    looks.set(s.id, { ...looks.get(s.id), deck: places[(first + k) % places.length], deckFill: col.soft, deckEdge: col.deep });
  });
  // (a customer's article's sub-heading in its copy's place, on the page's next colour)
  for (const s of bare.filter(placed)) {
    const col = next();
    looks.set(s.id, { ...looks.get(s.id), deck: s.arrange!.deck as Exclude<Arrange["deck"], "under" | undefined>, deckFill: col.soft, deckEdge: col.deep });
  }
  return bare.map((s) => (looks.has(s.id) ? { ...s, look: looks.get(s.id) } : s));
}

/** A look as part of a cache key. */
export const lookKey = (s: Story) => (s.look ? JSON.stringify(s.look) : "") + (s.arrange ? `|${JSON.stringify(s.arrange)}` : "");
