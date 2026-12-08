// The page helpers the layout engine (layout/engine.ts) shares: a story's
// rank and usual widths, the headline rules between stories, placed modules
// set out as elements. (The old packer that lived here -- a skyline and a
// beam search -- was taken out on 26 Oct 2026: every page is the engine's.)
import type { Element } from "@ck/shared/contract";
import { wordForWord, type Story } from "../store.ts";
import type { Measurer } from "./measure.ts";
import { buildModule, place, type Module, type PhotoMode, type Variant } from "./module.ts";
import { lookKey } from "./looks.ts";
import { BODY, GAP, GRID, INK, PT } from "./typography.ts";

export interface Band { top: number; bottom: number }

export interface PlacedModule {
  module: Module; col: number; x: number; y: number;
  /** a vertical rule in the gutter on its left, from its top down its
   * height: keeps its headline from reading on from its neighbour's */
  ruleLeft?: boolean;
}

export interface PagePlan {
  page: number;
  placed: PlacedModule[];
  elements: Element[];
  /** white space left inside the band, as a share of it */
  waste: number;
  /** column stretches left empty: [column, from y, to y] */
  gaps: { col: number; y0: number; y1: number }[];
}

const colX = (c: number) => GRID.left + c * GRID.pitch;
export interface Obstacle { x0: number; x1: number; y0: number; y1: number }

/** Column spans worth trying for a story of this rank, widest-preferred first. */
export function spansFor(rank: number): number[] {
  // a headline in one column is only for a brief: anything bigger gets two at least
  return [[4, 5, 6, 3, 8], [4, 3, 5, 2], [3, 2, 4], [2, 3], [1, 2]][Math.min(rank, 5) - 1];
}

/** A story's rank on its page: the page's lead is 1; short items are briefs. */
export function rankOf(s: Story, lead: boolean): number {
  if (lead) return 1;
  if (s.bodies.long.length < 600) return 5;
  return Math.min(5, Math.max(2, s.priority + 1));
}



/** Two headlines of about the same size side by side, starting level:
 * they read as one run-on line. */
export function tombstoned(a: PlacedModule, b: PlacedModule): boolean {
  const ha = a.module.headSize, hb = b.module.headSize;
  return a.col + a.module.cols === b.col && !b.ruleLeft && Math.abs(a.y - b.y) < 2 * BODY.pitch && ha > 0 && hb > 0
    && Math.abs(ha - hb) < 0.15 * Math.max(ha, hb);
}

/** `b` is less important than `a`, no wider, yet has the bigger headline. (A customer's article in a
 * copy isn't ranked by the desk -- its tick isn't importance, and its own title, often long, sets its
 * size: 7 Nov's copies failed this on articles beside each other and the day's news. None may outdo
 * a page's lead of the day's news.) */
export const outranks = (a: Module, b: Module) =>
  a.rank < b.rank && b.cols <= a.cols && b.headSize > a.headSize + 0.5 * PT
  && !wordForWord(a.story) && (a.rank === 1 || !wordForWord(b.story));

/** A headline (with kicker) taking over 30% of its story -- briefs aside. */
export const headlineHeavy = (m: Module) => m.headSize > 0 && m.rank < 5 && m.headlineHeight / m.height > 0.3;

/** A page's placed stories as elements, with a thin rule over every story
 * stacked under another one. */
export function renderPlaced(placed: PlacedModule[], extra: Element[] = []): Element[] {
  const gap = GAP.betweenStories;
  const elements: Element[] = [];
  // (on trial, looks.ts: a story on a soft background or in a coloured frame -- the box its rule)
  const boxed = (q: PlacedModule) => !!q.module.box;
  for (const p of placed) {
    const box = p.module.box;
    if (box) {
      elements.push({ id: `${p.module.story.id}-box`, kind: "rect", articleId: p.module.story.id, x: p.x, y: p.y, width: p.module.width, height: p.module.height,
                      ...(box.fill ? { fill: box.fill } : {}), ...(box.stroke ? { stroke: box.stroke, strokeWidth: 1.2 * PT } : {}) });
    }
    elements.push(...place(p.module.elements, p.x, p.y));
    const besideBox = placed.some((q) => boxed(q) && q.col + q.module.cols === p.col && q.y < p.y + p.module.height && p.y < q.y + q.module.height);
    if (p.ruleLeft && !box && !besideBox) {
      const rx = p.x - GRID.gutter / 2;
      elements.push({ id: `${p.module.story.id}-vrule`, kind: "line", articleId: p.module.story.id,
                      x1: rx, y1: p.y, x2: rx, y2: p.y + p.module.height, color: INK, width: GAP.storyRule });
    }
    // the story above, sharing columns, ending in the space just over this one
    // (exactly the gap, or a little short of it): the rule halfway between
    const above = placed.filter((q) => q !== p && Math.min(q.col + q.module.cols, p.col + p.module.cols) > Math.max(q.col, p.col))
      .filter((q) => !q.module.story.editorsColumn && !boxed(q)) // (its frame is the rule)
      .map((q) => q.y + q.module.height).filter((b) => b <= p.y - gap + 2 && b > p.y - gap - 2 * BODY.pitch);
    // the editor's column framed: a thin line round the whole of it
    if (p.module.story.editorsColumn) {
      const id = p.module.story.id, x0 = p.x, x1 = p.x + p.module.width, y1 = p.y + p.module.height;
      for (const [k, [a, b, c, d]] of [[x0, p.y, x1, p.y], [x1, p.y, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, p.y]].entries()) {
        elements.push({ id: `${id}-frame${k}`, kind: "line", articleId: id, x1: a, y1: b, x2: c, y2: d, color: INK, width: 1 * PT });
      }
      continue;
    }
    if (above.length && GAP.storyRule > 0 && !box) {
      const ry = (Math.max(...above) + p.y) / 2;
      elements.push({ id: `${p.module.story.id}-rule`, kind: "line", articleId: p.module.story.id,
                      x1: p.x, y1: ry, x2: p.x + p.module.width, y2: ry, color: INK, width: GAP.storyRule });
    }
  }
  return [...elements, ...extra];
}

export { colX };

export class Packer {
  private cache = new Map<string, Promise<Module>>();
  private m: Measurer;
  constructor(m: Measurer) {
    this.m = m;
  }

  module(story: Story, rank: number, cols: number, variant: Variant, mode: PhotoMode = 0): Promise<Module> {
    const key = `${story.id}|${rank}|${cols}|${variant}|${mode}|${lookKey(story)}`;
    if (!this.cache.has(key)) this.cache.set(key, buildModule(story, rank, cols, variant, this.m, mode));
    return this.cache.get(key)!;
  }

  /** A story's usual size: its preferred span, full text, usual photo. */
  async naturalArea(story: Story, lead: boolean): Promise<number> {
    const rank = rankOf(story, lead);
    const mod = await this.module(story, rank, spansFor(rank)[0], "long");
    return mod.width * (mod.height + GAP.betweenStories);
  }
}
