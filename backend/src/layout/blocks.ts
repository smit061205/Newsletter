// Every way a story can be set on the page: for each width it may take, each
// length on its ladder (editorial/ladder.ts) and each way of showing its
// photo, the module (module.ts) and its exact height -- what the page solver
// (layout/guillotine.ts) chooses from. Settings that break the desk's rules
// are left out, so the solver can't choose them:
//   - a headline, kicker or deck line that doesn't fill its width (S2);
//   - a headline over 30% of its story (gate 3);
//   - a body set loosely (S9);
//   - a wide photo layout the photo rules don't allow.
// Each setting also says how much taller it can be made without a new text:
// a little more space under the headline and the sub-heading (2.5pt each, as
// the gap closer did), and the body's line pitch up to 2% looser.
import { atRung, type Rung } from "../editorial/ladder.ts";
import { alwaysPrinted, wordForWord, type Story } from "../store.ts";
import type { Measurer } from "./measure.ts";
import { buildModule, theirShare, type Module, type PhotoMode } from "./module.ts";
import { headlineHeavy, spansFor } from "./pack.ts";
import { lookKey } from "./looks.ts";
import { STORY_P90_EM, storyLooseness } from "./style.ts";
import { BODY, GRID, HEADLINE, MAX_STORY_COLS, PT } from "./typography.ts";
import { profile } from "../profile.ts";

export interface Option {
  module: Module;
  /** the rung it's set at (index into the story's ladder, 0 = longest) */
  rung: number;
  height: number;
  /** how much taller it can be made (px): header spacing, then a looser pitch */
  stretch: number;
  /** how much the desk dislikes it: copy cut, photo lost, loose lines */
  cost: number;
  /** a customer's photos taking more of his short article than they may (module.ts theirShare) */
  big?: boolean;
}

/** Most extra space under the headline, and under the sub-heading (fit.ts SPREAD). */
export const HEAD_SPREAD = 2.5 * PT;
/** Most a body's pitch may open up. */
export const PITCH_STRETCH = 0.02;

/** Lines in a module's tallest column (its body lines over its columns, rounded up). */
export const columnLines = (mod: Module) => Math.ceil(mod.bodyLines / Math.max(1, mod.cols));

/** How much taller a module can be made without new text. */
export function stretchOf(mod: Module): number {
  const hasDeck = mod.deckSize > 0;
  return (hasDeck ? 2 * HEAD_SPREAD : HEAD_SPREAD) + columnLines(mod) * mod.pitch * PITCH_STRETCH;
}

/** Every story's columns end level where they can (the profile's `levelColumns`: the Urdu paper). */
const LEVEL = !!profile.type.body.levelColumns;

/** How much a story's copy matters, by rank: losing a lead's copy costs most. */
const WEIGHT = [3, 2, 1.5, 1, 0.7];

/** The most lines a headline down one column runs to. */
export const ONE_COLUMN_HEAD_LINES = 6;
/** A sub-heading's last line reaching this share of its width is full (layout/module.ts deckFill). */
export const DECK_FILL = 0.95;

export class Blocks {
  private tables = new Map<string, Promise<Option[]>>();
  /** on trial (layout/looks.ts): the paper's seed for its pages' colours; none, no colours */
  lookSeed?: number;
  /** ... and every story framed (a trial) */
  lookFrames?: boolean;
  private m: Measurer;
  private ladders: Map<string, Rung[]>;
  constructor(m: Measurer, ladders: Map<string, Rung[]>) {
    this.m = m;
    this.ladders = ladders;
  }

  /** Articles printed word for word whose title is too long for the desk's headline rules at every
   * width: set anyway, where the headline takes least of the story (engine.ts sizeOf, 2 Dec). */
  private heavyOk = new Set<string>();
  /** Lets `id`'s big headline through; false if it already was. */
  allowHeavy(id: string): boolean {
    if (this.heavyOk.has(id)) return false;
    this.heavyOk.add(id);
    this.forget(id);
    return true;
  }

  /** A story's settings measured again (its ladder changed). */
  forget(id: string) {
    for (const k of [...this.tables.keys()]) if (k.startsWith(`${id}|`)) this.tables.delete(k);
  }

  rungs(story: Story): Rung[] {
    return this.ladders.get(story.id) ?? [{ body: story.bodies.long, words: story.bodies.long.split(/\s+/).length, from: "long" }];
  }

  /** The widths a story of this rank may take on a page: a brief two to
   * three columns, a story two or more (a lead three or more), up to the widest a
   * story may be; one column only where an ad leaves a strip that wide (`oneColumn`:
   * a word or two to a line looks off, the developer, 31 Oct). Its usual widths
   * (pack.ts spansFor) cost least. */
  widths(story: Story, rank: number, oneColumn = false): number[] {
    if (story.editorsColumn) return [2]; // (two columns, always: the editor, 30 Oct)
    const most = story.fullWidth ? GRID.columns : MAX_STORY_COLS;
    const least = oneColumn ? 1 : 2;
    const [from, to] = rank >= 5 ? [least, 3] : rank === 1 ? [3, most] : rank === 2 ? [2, most] : [least, most];
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).filter((k) => k <= most);
  }

  /** The rank a story is set at: its own, else lower until some width has a
   * setting (a short story at the top of a page can't carry a lead's
   * headline over 30% of it: 26 Oct's page 3 had no design at all). */
  async settable(story: Story, rank: number, oneColumn = false): Promise<number> {
    for (let r = rank; r < 5; r++) {
      for (const cols of this.widths(story, r, oneColumn)) if ((await this.options(story, r, cols)).length) return r;
    }
    return 5;
  }

  /** Every acceptable setting of `story` at `cols` columns, shortest first. */
  options(story: Story, rank: number, cols: number): Promise<Option[]> {
    return wordForWord(story) ? this.fair(story, rank, cols) : alwaysPrinted(story) && story.photo ? this.withPhoto(story, rank, cols) : this.built(story, rank, cols);
  }

  /** The editor's Telegram news with its photos: no width that leaves the photo out while another
   * width shows it (18 Nov: all four of his news printed without the photos he sent). */
  private async withPhoto(story: Story, rank: number, cols: number): Promise<Option[]> {
    const got = await this.built(story, rank, cols);
    if (!got.length || got.some((o) => !o.module.photoDropped)) return got;
    for (const c of this.widths(story, rank)) {
      if (c !== cols && (await this.built(story, rank, c)).some((o) => !o.module.photoDropped)) return [];
    }
    return got;
  }

  private built(story: Story, rank: number, cols: number): Promise<Option[]> {
    // (by its wording too: a copy's headline that won't set is tried again as the paper's own)
    // (and its look, on trial: layout/looks.ts)
    const key = `${story.id}|${rank}|${cols}|${story.headline}|${story.deck}|${lookKey(story)}`;
    if (!this.tables.has(key)) this.tables.set(key, this.build(story, rank, cols));
    return this.tables.get(key)!;
  }

  /** A customer's article: no width where its photos can only be big for its text, while another
   * width shows them at a size it carries (15 Nov: a 95-word article set 5 columns wide under a tall photo). */
  private async fair(story: Story, rank: number, cols: number): Promise<Option[]> {
    const got = await this.built(story, rank, cols);
    if (!got.length || got.some((o) => !o.big)) return got;
    for (const c of this.widths(story, rank)) {
      if (c !== cols && (await this.built(story, rank, c)).some((o) => !o.big && !o.module.photoDropped)) return [];
    }
    return got;
  }

  private async build(story: Story, rank: number, cols: number): Promise<Option[]> {
    const rungs = this.rungs(story);
    const top = rungs[0].words;
    const modes: PhotoMode[] = !story.photo ? [0] : (story.photos?.length ?? 0) >= 2 && cols >= 4 ? [0, 1, 2] : cols >= 2 ? [0, 1] : [0];
    const out: Option[] = [];
    const heavy = this.heavyOk.has(story.id);
    // the rank's headline, else a step or two smaller: a short story at the
    // top of its page can't carry a lead's headline (over 30% of it)
    const sizes = [1, 0.85, 0.72];
    const full = HEADLINE.sizeFor(rank, cols);
    for (const [i, r] of rungs.entries()) {
      for (const mode of modes) {
        for (const [k, f] of sizes.entries()) {
          // (never a step below the paper's smallest headline: 28 Oct)
          if (k > 0 && full * sizes[k - 1] <= HEADLINE.min) break;
          const head = f === 1 ? undefined : { max: Math.max(HEADLINE.min, full * f), min: Math.max(HEADLINE.min, full * f * 0.72) };
          const mod = await buildModule(atRung(story, r), rank, cols, "long", this.m, mode, BODY.pitch, head);
          if (!Number.isFinite(mod.height)) break; // a photo layout the rules don't allow
          // (down one column too: a word wider than the column ran into the next line, 28 Oct; an article
          // printed word for word keeps its own title, however short: a sister paper's left out for one, 5 Nov)
          if (mod.displayFill < 0.97 && !wordForWord(story)) continue;
          if (headlineHeavy(mod) && !heavy) continue;
          // a brief's headline too: at most four lines, under half the brief
          // (22 Oct: a one-column brief under a nine-line headline)
          const headLines = mod.elements.filter((e) => new RegExp(`^${story.id}-h\\d+$`).test(e.id)).length;
          if (rank >= 5 && !heavy && (headLines > (cols === 1 ? ONE_COLUMN_HEAD_LINES : 4) || mod.headlineHeight > 0.45 * mod.height)) continue;
          // (a headline down one column that runs on and on, eight lines on 30 Oct: a wider setting for that story)
          if (cols === 1 && headLines > ONE_COLUMN_HEAD_LINES) continue;
          const loose = storyLooseness(mod.elements);
          if (loose > STORY_P90_EM) break;
          // a wide photo that comes out like the usual one adds nothing
          if (mode && !(mode === 2 && wordForWord(story)) && out.some((o) => o.rung === i && Math.abs(o.height - mod.height) < PT)) break;
          const cost = WEIGHT[Math.min(rank, 5) - 1] * (top - r.words) / Math.max(1, top)
            + (mod.photoDropped ? 1 + WEIGHT[Math.min(rank, 5) - 1] : 0) + (mode ? 0.1 : 0) + (r.from === "longer" ? 0.15 : 0) + loose * 2
            + (spansFor(rank).includes(cols) ? 0 : cols === 1 ? 1 : 0.3) + k * 0.4
            // (a customer's article prints the photos its copy was given: a width that shows fewer costs as
            // much as a photo left out -- at 0.5 the planner set it narrow beside one photo in 5 of 8 copies, 14 Nov)
            + (wordForWord(story) ? 1.5 * Math.max(0, (story.photos?.length ?? 0) - mod.elements.filter((e) => e.kind === "image").length) : 0)
            // (a customer's article's photos where its copy puts them, 9 Dec: beside the text, or across it)
            + (wordForWord(story) && story.arrange?.photo ? (placedAs(mod) === (story.arrange.photo === "left" || story.arrange.photo === "right" ? "side" : "across") ? 0 : 1) : 0)
            // (columns ending a line apart: a width where it can end level wins)
            + (LEVEL && mod.short ? 2 : 0)
            // (a customer's or the editor's own title, word for word, where it fills its lines: its last line
            // ended far short of the edge, 18 Nov -- "title line's end left too much space")
            + (wordForWord(story) ? 6 * Math.max(0, 0.97 - mod.displayFill) : 0)
            // (a sub-heading too short for the width: a blank stretch after it -- 20 Nov's lead across
            // the page, its one-line sub-heading two thirds of the way; a width it fills wins)
            + 4 * Math.max(0, DECK_FILL - (mod.deckFill ?? 1))
            // (a title let through as too long for its text: the setting where it takes least of the story)
            + (heavy ? 6 * Math.max(0, mod.headlineHeight / mod.height - 0.3) : 0);
          // (a customer's photos taking more of a short article than they may: only where nothing smaller shows them)
          const over = Number.isFinite(theirShare(story, r.words)) ? mod.elements.reduce((a, e) => a + (e.kind === "image" ? e.width * e.height : 0), 0) / (mod.width * mod.height) - theirShare(story, r.words) : 0;
          const big = over > 0;
          // (the more over, the worse: the planner takes the smallest it can)
          out.push({ module: mod, rung: i, height: mod.height, stretch: stretchOf(mod), cost: cost + (big ? 2 + 10 * over : 0), ...(big ? { big } : {}) });
          // (a customer's article, its title as given, has its smaller headlines too: one under a short page
          // lead had only its full 52pt over the lead's 37pt, and the page broke the headlines' order --
          // 17 Nov, the developer: "fix the headline sizes follow importance issue too". The usual stories
          // keep one: their own size changes with their wording)
          if (!wordForWord(story)) break;
        }
      }
    }
    // a customer's article always shows its photo: a width where it can't is no option for it
    // (and any story keeps its photo at a width with lengths that show it: the editor's pages have one with every story)
    // (and its columns end level where any of its settings at this width do: Urdu's joined letters take
    // no spacing, so its uneven settings were many, 5 Nov; a width with none level keeps them for the planner)
    if (LEVEL && out.some((o) => !o.module.short)) out.splice(0, out.length, ...out.filter((o) => !o.module.short));
    // (a customer's article: its photos at a size its text carries, where any setting at this width has them so)
    if ((wordForWord(story) || alwaysPrinted(story)) && out.some((o) => !o.big && !o.module.photoDropped)) out.splice(0, out.length, ...out.filter((o) => !o.big));
    // (one printed exactly as given: every photo it was given, where any setting at this width shows them all, 9 Dec)
    const all = (o: Option) => o.module.elements.filter((e) => e.kind === "image").length >= Math.min(4, story.photos?.length || (story.photo ? 1 : 0));
    if (story.exact && out.some(all)) out.splice(0, out.length, ...out.filter(all));
    const shown = out.filter((o) => !o.module.photoDropped);
    // (a customer's article given its copy's few photos prints them side by side where the width takes them, 3 Nov)
    const row = wordForWord(story) ? shown.filter((o) => o.module.photoMode === 2) : [];
    return (row.length ? row : story.photo && (wordForWord(story) || shown.length >= 2 || (alwaysPrinted(story) && shown.length)) ? shown : out).sort((a, b) => a.height - b.height);
  }

  /** The heights a story can take at its widths (px), for planning a page: [shortest, longest]. */
  async range(story: Story, rank: number): Promise<{ cols: number; min: number; max: number }[]> {
    const out: { cols: number; min: number; max: number }[] = [];
    for (const cols of this.widths(story, rank)) {
      const opts = await this.options(story, rank, cols);
      if (opts.length) out.push({ cols, min: opts[0].height, max: opts[opts.length - 1].height + opts[opts.length - 1].stretch });
    }
    return out;
  }
}

/** How a story's photos are set: beside its text, across it, or none. */
const placedAs = (mod: Module): "side" | "across" | "none" => {
  const imgs = mod.elements.filter((e) => e.kind === "image");
  if (!imgs.length) return "none";
  return mod.photoMode === 2 || imgs.length > 1 || imgs[0].width >= mod.width - (mod.box ? 30 : 2) ? "across" : "side";
};

/** A module's body set at a looser pitch, rebuilt (the same text and photo). */
export async function atPitch(mod: Module, pitch: number, m: Measurer): Promise<Module> {
  return buildModule(mod.story, mod.rank, mod.cols, mod.variant, m, mod.photoMode, Math.min(pitch, BODY.pitch * (1 + PITCH_STRETCH)), mod.head);
}
