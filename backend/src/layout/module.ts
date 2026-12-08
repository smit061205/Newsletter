// One story laid out at its own natural size: a "module", k columns wide and
// exactly as tall as its content -- the way a news desk sizes a story, not
// stretched to fill a box someone else drew.
//
//   - headline size comes from the story's rank and the columns it spans
//     (the profile's ladder); it only ever steps DOWN, to keep within the
//     rank's line limit, avoid a lone last word or a word wider than the column;
//   - the photo follows the print desk's photo rules (typography.ts PHOTO),
//     at its natural shape, at the right of the story;
//   - the body is set at the paper's size and line pitch and balanced across
//     the columns, so they all end on the same line.
// Every line is measured in Chromium (measure.ts), so the height is exact.
import type { Element, ImageElement, TextElement } from "@ck/shared/contract";
import { columnElements, DISPLAY_SAFETY, r1, splitParagraphs, stackLines, widowed, type Frame } from "./compose.ts";
import type { Line, Measurer } from "./measure.ts";
import { setDisplay, type DisplaySpec } from "./display.ts";
import { normalizeStory } from "./text.ts";
import { profile } from "../profile.ts";
import { INK, BODY, CAPTION, DECK, GAP, GRID, HEADLINE, KICKER, PHOTO, PT } from "./typography.ts";
import { alwaysPrinted, wordForWord, type Story } from "../store.ts";

export type Variant = "long" | "medium" | "short";

/** The paper's own script is a kerned one (Hindi, Urdu): see the body's line width. */
const KERNED_PAPER = profile.language.lang === "hi" || profile.language.lang === "ur";

/** How the story's pictures are shown: 0 = one photo beside the text (the
 * usual), 1 = one photo across the whole story, 2 = two photos side by side
 * across it. The wider layouts are for pages with room to spare. */
export type PhotoMode = 0 | 1 | 2;

export interface Module {
  story: Story;
  rank: number;
  cols: number;
  variant: Variant;
  photoMode: PhotoMode;
  width: number;
  height: number;
  /** positioned with the module's top-left at (0, 0) */
  elements: Element[];
  /** the story has a photo but no acceptable size for it fits this width */
  photoDropped: boolean;
  headlineHeight: number;
  bodyLines: number;
  /** the body's line pitch (the profile's, or within 2% of it) */
  pitch: number;
  /** the headline's size (0 without one) */
  headSize: number;
  /** the least full display line (headline, kicker, deck), as a share of its width */
  displayFill: number;
  /** the sub-heading's size (0 without one) */
  deckSize: number;
  /** how far across its width the sub-heading's last line reaches (1: to the edge, or none):
   * a short sub-heading set as it is ends short, a blank stretch under the headline (20 Nov) */
  deckFill?: number;
  /** lines its text columns end short of its foot, in all (0: level; a column under a photo
   * holding none aside) -- a short column is white space in the story (5 Nov) */
  short?: number;
  /** a headline size band set from outside (layout/fit.ts, so two
   * neighbours' headlines differ): kept by every rebuild */
  head?: HeadBand;
  /** on trial (layout/looks.ts): the story's soft background or coloured frame, drawn round it as placed (pack.ts) */
  box?: { fill?: string; stroke?: string };
}

/** Bounds on a module's headline size, contract px. */
export interface HeadBand { max?: number; min?: number }

export const spanWidth = (cols: number) => cols * GRID.column + (cols - 1) * GRID.gutter;

/** The least a photo `k` columns wide must give, pixels to the printed inch: the paper's (150) for
 * a wider photo -- a small one blown up across 4 columns printed blurred (the editor, 3 Nov) --
 * and two thirds of it at the narrowest (PIB's photos, 466 pixels wide, print 2 columns at 129:
 * held to 150 they were left out, the front lead's with them, 3 Nov). */
export const leastPpi = (k: number) => (k <= PHOTO.minCols ? PHOTO.minPpi * 2 / 3 : PHOTO.minPpi);
/** A photo too small to print sharp at any width, even the narrowest: only then may a customer's
 * print a little soft (7 Nov: one that was sharp at 3 columns ran across 5 at 111 ppi). */
export const neverSharp = (px: number) => px / (spanWidth(PHOTO.minCols) / 300) < leastPpi(PHOTO.minCols);

/** Move a module's elements to (dx, dy). */
export function place(elements: Element[], dx: number, dy: number): Element[] {
  return elements.map((e) => (e.kind === "line"
    ? { ...e, x1: r1(e.x1 + dx), x2: r1(e.x2 + dx), y1: r1(e.y1 + dy), y2: r1(e.y2 + dy) }
    : e.kind === "path" ? e
    : { ...e, x: r1(e.x + dx), y: r1(e.y + dy) }));
}

export async function fitLines(m: Measurer, text: string, width: number, font: string, start: number, min: number,
                        maxLines: number): Promise<{ size: number; lines: Line[] }> {
  const sizes: number[] = [];
  for (let s = start; s >= min - 0.01; s -= PT) sizes.push(s);
  if (!sizes.length) sizes.push(min);
  const tries = await m.breakLines(sizes.map((size) => ({ paras: [text], width, font, size, safety: DISPLAY_SAFETY })));
  const fitsWidth = (ls: Line[]) => ls.every((l) => l.width <= width * DISPLAY_SAFETY);
  let i = tries.findIndex((ls) => ls.length <= maxLines && !widowed(ls) && fitsWidth(ls));
  if (i === -1) i = tries.findIndex((ls) => ls.length <= maxLines && fitsWidth(ls));
  if (i === -1) i = tries.findIndex(fitsWidth);
  if (i === -1) i = tries.length - 1;
  return { size: sizes[i], lines: tries[i] };
}

/** The smallest common bottom at which `n` lines fit in columns starting at
 * `tops`, and how many lines each column takes: every column ends on that
 * bottom or one line above it -- the spare lines come off the last columns
 * one each, never all off the last one (which left it several lines short). */
// (`holes`: lines a column gives up to a sub-heading's box in its middle, layout/looks.ts)
function balance(tops: number[], n: number, pitch: number, holes?: number[]): { bottom: number; caps: number[] } {
  const capsAt = (b: number) => tops.map((t, i) => Math.max(0, Math.floor((b - t + 0.01) / pitch) - (holes?.[i] ?? 0)));
  const candidates = tops.flatMap((t, i) => Array.from({ length: n + 1 + (holes?.[i] ?? 0) }, (_, j) => t + j * pitch)).sort((a, b) => a - b);
  let bottom = Math.max(...tops) + n * pitch;
  for (const b of candidates) {
    if (capsAt(b).reduce((a, c) => a + c, 0) >= n) { bottom = b; break; }
  }
  const caps = capsAt(bottom);
  let spare = caps.reduce((a, c) => a + c, 0) - n;
  for (let round = 0; spare > 0 && round < n; round++) {
    for (let i = caps.length - 1; i >= 0 && spare > 0; i--) {
      if (caps[i] > 0) { caps[i]--; spare--; }
    }
  }
  return { bottom, caps };
}

/** The most of a customer's photo cut away to share a row's height with another of another width or shape
 * (0.25 on 3 Nov; 0.35 on 9 Dec: two like photos across 5 columns, 3 and 2 wide, were refused and one printed large). */
const THEIR_CROP = 0.35;

const imageSizes = new Map<string, { width: number; height: number } | null>();

/** How tall the ribbon with the editor's column's title is (px). */
const RIBBON_HEIGHT = 32 * PT;
/** How far the editor's column's text stands in from its frame (px). */
const COLUMN_INSET = 7 * PT;
/** How far a story on a soft background or in a coloured frame stands in from its edge (px; looks.ts). */
const BOX_PAD = 7 * PT;
/** How far a sub-heading's words stand in from the edges of its coloured ground (px). */
const GROUND_PAD = 5 * PT;
const GROUND_PAD_Y = 4 * PT;
/** The fewest lines a column holds under a sub-heading's box, or above and below it. */
const BY_BOX = 3;
/** The fewest lines a column under a side photo holds, if it holds any. */
const UNDER_PHOTO = 4;
/** The most of a photo cut off to bring the columns under it onto the lines' grid. */
const SNAP_CROP = 0.015;
/** A customer's article this short (words) is a short one: its photos take less of it. */
const SHORT_ARTICLE = 160;
/** How much of a customer's article its photos may take, where a smaller setting shows them: a short
 * one's under half (the developer, 15 Nov: 95-word articles printed three photos across 6 columns, or
 * one 4 columns wide, "too much expanded or big while article's text itself is small"). */
// (the editor's Telegram news too: his short items' photos failed the usual share at every width, and all
// four printed without them, 18 Nov)
// (one printed exactly as given: all its photos, however short its text -- the editor, 9 Dec)
export const theirShare = (story: Story, words: number) => (!wordForWord(story) && !alwaysPrinted(story) ? Infinity : story.exact ? EXACT_SHARE : words < SHORT_ARTICLE ? 0.5 : 0.6);
/** How much of an article printed exactly as given its photos may take. */
const EXACT_SHARE = 0.9;

async function sizeOf(url: string, m: Measurer) {
  if (!imageSizes.has(url)) imageSizes.set(url, await m.imageSize(url));
  return imageSizes.get(url) ?? null;
}

/** Two photos side by side across the story (a customer's article: up to three, 3 Nov), cut to
 * one common height (each loses at most PHOTO.maxCrop), sharing the story's width. */
/** Where a story's columns are: the paper's grid, or a little narrower inside a box (looks.ts). */
interface Geo { colAt: (i: number) => number; span: (k: number) => number }
const GRID_GEO: Geo = { colAt: (i) => i * (GRID.column + GRID.gutter), span: spanWidth };

async function photoRows(story: Story, cols: number, y: number, m: Measurer, geo: Geo = GRID_GEO): Promise<{ elements: Element[]; bottom: number }[]> {
  const theirs = wordForWord(story);
  // (each photo at least PHOTO.minCols wide: as many as the width takes; three that won't go together, two)
  const out: { elements: Element[]; bottom: number }[] = [];
  // (the editor's own article with four photos: two above two, 29 Nov -- four in a row would take the full width)
  const photos = story.photos ?? [];
  // (a customer's photos: the ones whose shapes go together, not just the first -- 9 Dec, the editor's
  // 5 photos, a tall one first, printed one large photo in 4 of 5 copies: every row held the tall one)
  const ratios = new Map<string, number>();
  for (const u of photos) { const sz = await sizeOf(u, m); if (sz) ratios.set(u, sz.width / sz.height); }
  const set = (n: number): string[] => {
    if (!theirs) return photos.slice(0, n);
    // the n wide enough to go side by side whose shapes differ least, in the order given
    const wide = photos.filter((u) => (ratios.get(u) ?? 0) >= 0.75).sort((a, b) => ratios.get(a)! - ratios.get(b)!);
    if (wide.length < n) return photos.slice(0, n);
    let best = 0;
    for (let i = 1; i + n <= wide.length; i++) {
      if (wide[i + n - 1] && ratios.get(wide[i + n - 1])! / ratios.get(wide[i])! < ratios.get(wide[best + n - 1])! / ratios.get(wide[best])!) best = i;
    }
    const got = wide.slice(best, best + n);
    return n === 4 ? got : photos.filter((u) => got.includes(u));
  };
  if (theirs && photos.length >= 4) {
    // (two above two: like shapes paired, each row its own height)
    const four = set(4);
    const top = await photoRow(story, four.slice(0, 2), cols, y, m, theirs, 0, geo);
    const below = top && await photoRow(story, four.slice(2, 4), cols, top.bottom - GAP.afterCaption, m, theirs, 2, geo);
    if (top && below) out.push({ elements: [...top.elements, ...below.elements], bottom: below.bottom });
  }
  for (let n = Math.min(theirs ? 3 : 2, Math.floor(cols / PHOTO.minCols), photos.length); n >= 2; n--) {
    const row = await photoRow(story, set(n), cols, y, m, theirs, 0, geo);
    if (row) out.push(row);
  }
  return out;
}

async function photoRow(story: Story, urls: string[], cols: number, y: number, m: Measurer, theirs: boolean, first = 0,
                        { colAt, span }: Geo = GRID_GEO): Promise<{ elements: Element[]; bottom: number } | null> {
  if (urls.length < 2 || cols < 4) return null;
  const parts: { k: number; x: number }[] = [];
  for (let i = 0, at = 0; i < urls.length; i++) {
    const k = Math.floor(cols / urls.length) + (i < cols % urls.length ? 1 : 0);
    parts.push({ k, x: colAt(at) });
    at += k;
  }
  // landscape: tall pictures side by side would take the story over (a customer's own photos,
  // often a phone's, may be squarer: the story's share of picture still limits them)
  const sizes = await Promise.all(urls.map((u) => sizeOf(u, m)));
  if (sizes.some((sz) => !sz || sz.width / sz.height < (theirs ? 0.75 : 1.25))) return null;
  const naturals = parts.map((p, i) => span(p.k) * sizes[i]!.height / sizes[i]!.width);
  const h = Math.min(...naturals);
  // (a customer's photos, of all shapes, may lose a little more to share one height: 3 Nov)
  if (naturals.some((n) => h < n * (1 - (theirs ? THEIR_CROP : PHOTO.maxCrop))) || h < PHOTO.minHeight) return null;
  if (parts.some((p, i) => sizes[i]!.width / (span(p.k) / 300) < (theirs && neverSharp(sizes[i]!.width) ? PHOTO.minPpi * 0.6 : PHOTO.minPpi))) return null;
  return {
    elements: parts.map((p, i) => ({ id: `${story.id}-photo${first + i}`, kind: "image" as const, articleId: story.id,
                                     x: r1(p.x), y: r1(y), width: r1(span(p.k)), height: r1(h), url: urls[i], fit: "cover" as const })),
    bottom: y + h + GAP.afterPhoto + GAP.afterCaption,
  };
}

export async function buildModule(story: Story, rank: number, cols: number, variant: Variant, m: Measurer,
                                  photoMode: PhotoMode = 0, pitch = BODY.pitch, head?: HeadBand): Promise<Module> {
  const mod = await build(story, rank, cols, variant, m, photoMode, pitch, head);
  return head ? { ...mod, head } : mod;
}

async function build(story: Story, rank: number, cols: number, variant: Variant, m: Measurer,
                     photoMode: PhotoMode, pitch: number, head?: HeadBand): Promise<Module> {
  const aid = story.id;
  // (the editor's column: its text inside its frame, in from the line)
  // (a customer's article: its sub-heading in its copy's place, on a grey ground where the page has no colour, 9 Dec)
  const turnDeck = story.arrange?.deck && story.arrange.deck !== "under" ? story.arrange.deck : undefined;
  const look = story.editorsColumn ? undefined : turnDeck && !story.look?.deck ? { ...story.look, deck: turnDeck, deckFill: "#eeeeee", deckEdge: INK } : story.look;
  // (and its photo: beside the text on the left)
  const photoLeft = story.arrange?.photo === "left";
  // (on trial, layout/looks.ts: a story on a soft background or in a coloured frame, its text in from the edge)
  const boxed = !!(look?.tint || look?.border);
  const inset = story.editorsColumn ? COLUMN_INSET : boxed ? BOX_PAD : 0;
  const w = spanWidth(cols) - 2 * inset;
  // the body's columns: the paper's, or a little narrower inside a box
  const colW = boxed ? (w - (cols - 1) * GRID.gutter) / cols : GRID.column;
  const colAt = (i: number) => i * (colW + GRID.gutter);
  const span = (k: number) => (boxed ? k * colW + (k - 1) * GRID.gutter : spanWidth(k));
  // its sub-heading's place: a box in the text over its first two columns (three columns or
  // more: one beside it at least), else on its coloured ground under the headline
  const deckBox = look?.deck && look.deck !== "band" && cols >= 3 && photoMode !== 2 ? look.deck : null;
  const deckBand = !!look?.deck && !deckBox;
  const text = normalizeStory(story); // what's printed: the paper's digits, clean spacing
  const els: Element[] = [];

  // ---- header: kicker, headline, deck -- each line fitted to the story's
  // full width (display.ts), at the largest size the rank allows that fits
  let cursor = GAP.top;
  const hd = HEADLINE.sizeFor(rank, cols);
  let headSize = 0;
  let deckSize = 0;
  let deckFill = 1;
  let displayFill = 1;
  // a block set to fit, else (text too long for the rank's lines) the old
  // way: lines at their natural width, sized down to fit
  const display = async (txt: string, idp: string, spec: DisplaySpec, fallbackLines: number, upTo?: number, floor = spec.min, x0 = 0, width = w) => {
    const at = (sp: DisplaySpec) => setDisplay(m, txt, sp, `${aid}-${idp}`, aid, x0, cursor, width);
    let got = await at(spec)
      // too short to fill the width at this size: up to `upTo` (one rank up), the size it needs
      ?? (upTo && upTo > spec.max ? await at({ ...spec, max: upTo, min: spec.max }) : null);
    // too long: a line more, a little smaller -- up to two more (a long
    // headline), three in a narrow story, where a sub-heading takes three or four
    for (let more = 1; !got && spec.align === "fit" && more <= (cols <= 2 ? 3 : 2); more++) {
      got = await at({ ...spec, maxLines: spec.maxLines + more, min: Math.max(floor, spec.min * 0.85) });
    }
    if (got) {
      displayFill = Math.min(displayFill, spec.align === "fit" ? got.fill : 1);
      return got;
    }
    const lines = await fitLines(m, txt, width, spec.font, spec.max, spec.min, fallbackLines);
    const st = await stackLines(m, lines.lines, `${aid}-${idp}`, aid, x0, cursor, width, spec.font, lines.size, lines.size * spec.leading);
    displayFill = 0;
    // a one-column brief's short headline is centred, as the paper prints it
    const centred = rank === 5 && cols === 1;
    return { elements: centred ? st.elements.map((e) => (e.kind === "text" ? { ...e, align: "center" as const } : e)) : st.elements,
             bottom: st.bottom, size: lines.size, lines: lines.lines.length, fill: 0 };
  };
  // the kicker, then the headline: a kicker is always clearly smaller than its
  // headline -- sized from the headline as planned, and set again from the
  // headline as set when that came out smaller (a long one fitted to its lines:
  // 23 Oct's copy printed a 43pt kicker over a 40pt headline)
  const kicker = KICKER.none ? "" : text.kicker.trim();
  // the editor's column: its title on a ribbon at the top left, the story under it, in one wide column
  const ribbon = story.editorsColumn && profile.editorial.columnTitle ? RIBBON_HEIGHT : 0;
  const title = text.headline.trim();
  let kickerMax = Math.max(KICKER.min, hd * KICKER.ratio);
  for (let pass = 0; pass < 2; pass++) {
    els.splice(0);
    cursor = GAP.top + (ribbon ? ribbon + 3 * PT : 0);
    displayFill = 1;
    headSize = 0;
    let kickerSize = 0;
    if (kicker) {
      const got = await display(kicker, "k", { font: KICKER.font, max: kickerMax, min: KICKER.min, maxLines: 1, leading: KICKER.leading,
                                               align: "center" }, 2);
      els.push(...got.elements);
      kickerSize = got.size;
      cursor = got.bottom + GAP.afterKicker;
    }
    if (title) {
      // the rank's band, or the one set from outside (never below what the sub-heading needs,
      // nor the paper's smallest headline unless the band set from outside is smaller:
      // 28 Oct, a long headline given a line more shrank to 22pt under the editor's 28)
      const floor = Math.max(DECK.min * 1.3, Math.min(HEADLINE.min, head?.min ?? HEADLINE.min));
      const hMax = Math.max(floor, head?.max ?? Math.max(hd, head?.min ?? 0));
      const hMin = Math.min(hMax, Math.max(floor, head?.min ?? Math.max(HEADLINE.min, hMax * 0.72)));
      const got = await display(title, "h", { font: HEADLINE.font, max: hMax, min: hMin,
                                              maxLines: HEADLINE.maxLines(rank), leading: HEADLINE.leading, align: "fit",
                                              linesBonus: rank === 1 ? 0.25 : 0 }, HEADLINE.maxLines(rank),
                          head?.max ? undefined : HEADLINE.sizeFor(Math.max(1, rank - 1), cols), floor);
      els.push(...got.elements);
      headSize = got.size;
      cursor = got.bottom + GAP.afterHeadline;
    }
    const most = Math.max(KICKER.min, headSize * KICKER.ratio);
    if (!kicker || !headSize || kickerSize <= Math.max(KICKER.min, headSize * 0.8) + 0.01) break;
    kickerMax = most;
  }
  const headlineHeight = cursor;
  const deck = story.editorsColumn ? "" : text.deck.trim(); // (the editor's column has none, as the paper prints it)
  if (deck && !deckBox) {
    // (on its coloured ground, looks.ts: its words in from the ground's edges)
    const pad = deckBand ? GROUND_PAD : 0, ground = cursor;
    if (deckBand) cursor += GROUND_PAD_Y;
    // the sub-heading: clearly smaller than the headline, clearly larger than the body
    const ds = Math.min(Math.max(DECK.min, (headSize || hd) * DECK.ratio), (headSize || hd) / 1.3, Math.max(DECK.min, DECK.max));
    // every line across the full width, a little larger or smaller to do it
    // (28 Oct: a one-line sub-heading ending short left a gap the editor
    // asked to fill), still clearly under the headline; else as a short
    // paragraph, its last line free
    // (never much over the profile's share of the headline: 31 Oct's at 78% couldn't be told from their headlines)
    // (and never over the paper's largest sub-heading: a short one only fills part of the width then, 17 Nov)
    const full = await setDisplay(m, deck, { font: DECK.font, max: Math.max(DECK.min, Math.min((headSize || hd) / 1.25, ds * 1.05, DECK.max)), min: DECK.min,
                                             maxLines: cols <= 2 ? 3 : 2, leading: DECK.leading, align: "fit" }, `${aid}-d`, aid, pad, cursor, w - 2 * pad);
    if (full) displayFill = Math.min(displayFill, full.fill);
    const got = full ?? await display(deck, "d", { font: DECK.font, max: Math.max(ds, DECK.min), min: DECK.min, maxLines: 2, leading: DECK.leading,
                                                   align: "fit", lastFree: true }, 3, undefined, DECK.min, pad, w - 2 * pad);
    // (its ground's id starts as its lines' do: it moves with them when the story is made taller, guillotine.ts)
    if (deckBand) els.push({ id: `${aid}-dground`, kind: "rect", articleId: aid, x: 0, y: ground, width: w, height: got.bottom + GROUND_PAD_Y - ground, fill: look?.deckFill ?? "#eeeeee" });
    els.push(...got.elements);
    deckSize = got.size;
    // (set as a short paragraph: its last line ends where its words do -- the planner
    // takes a width where it reaches the edge, blocks.ts)
    if (!full) deckFill = got.fillAll ?? got.fill;
    cursor = got.bottom + (deckBand ? GROUND_PAD_Y : 0) + GAP.afterDeck;
  }
  // the sub-heading in a box over the text's first two columns (looks.ts), on its ground between two
  // lines of its deeper colour, its lines centred: set here, placed with the body below
  let quote: { elements: Element[]; height: number } | null = null;
  if (deck && deckBox) {
    const bw = span(2), inner = bw - 2 * GROUND_PAD;
    const ds = Math.min(Math.max(DECK.min, (headSize || hd) * DECK.ratio), (headSize || hd) / 1.3, Math.max(DECK.min, DECK.max));
    const { size, lines: dl } = await fitLines(m, deck, inner, DECK.font, ds, DECK.min, 5);
    const st = await stackLines(m, dl, `${aid}-q`, aid, GROUND_PAD, GROUND_PAD_Y, inner, DECK.font, size, size * DECK.leading);
    const h = st.bottom + GROUND_PAD_Y, edge = look?.deckEdge ?? INK, rule = 1.5 * PT;
    quote = { height: h, elements: [
      { id: `${aid}-qbox`, kind: "rect", articleId: aid, x: 0, y: 0, width: bw, height: h, fill: look?.deckFill ?? "#eeeeee" },
      { id: `${aid}-qrule0`, kind: "line", articleId: aid, x1: 0, y1: rule / 2, x2: bw, y2: rule / 2, color: edge, width: rule },
      { id: `${aid}-qrule1`, kind: "line", articleId: aid, x1: 0, y1: h - rule / 2, x2: bw, y2: h - rule / 2, color: edge, width: rule },
      ...st.elements.map((e) => ({ ...e, align: "center" as const })),
    ] };
    deckSize = size;
  }

  // ---- body lines, measured once
  const paras = splitParagraphs(text.bodies[variant]);
  // each paragraph at its best setting, and a line tighter and looser where
  // that sets well (linebreak.ts looseness) -- to end the columns level
  // (a kerned script, Hindi or Urdu, prints about a percent wider than it measures:
  // its lines broken that much short of the column, so none runs past it -- 24 Oct)
  const columns = story.editorsColumn ? 1 : cols;
  const measure = columns === 1 ? w : colW;
  const req = (loose: number) => ({ paras, width: KERNED_PAPER ? measure * 0.985 : measure, font: BODY.font, size: BODY.size, indent: BODY.indent, optimal: true,
                                    looseness: paras.map(() => loose) });
  const [lines, tighter, looser] = paras.length ? await m.breakLines([req(0), req(-1), req(1)]) : [[], [], []] as Line[][];
  const byPara = (ls: Line[]) => paras.map((_, i) => ls.filter((l) => l.para === i));
  const base = byPara(lines), minus = byPara(tighter), plus = byPara(looser);
  // the body `d` lines longer (or shorter): a line from each of the longest
  // paragraphs that set well that way; null if not enough of them can
  const withDelta = (d: number): Line[] | null => {
    const alt = d > 0 ? plus : minus;
    const can = paras.map((_, i) => i).filter((i) => alt[i].length === base[i].length + Math.sign(d))
      .sort((a, b) => base[b].length - base[a].length || a - b);
    if (can.length < Math.abs(d)) return null;
    const pick = new Set(can.slice(0, Math.abs(d)));
    return base.flatMap((ls, i) => (pick.has(i) ? alt[i] : ls));
  };
  // the body balanced over columns starting at `tops`: when that leaves the
  // last column(s) short, the body is set a line or two looser (columns end
  // level at the same foot) or else tighter (level a line higher) -- a short column is white space in the story
  // (`holes`: the lines each column gives up to a sub-heading's box in its middle)
  const capacity = (tops: number[], b: number, holes?: number[]) => tops.reduce((a, t, i) => a + Math.max(0, Math.floor((b - t + 0.01) / pitch) - (holes?.[i] ?? 0)), 0);
  // (how many lines short of the foot the columns holding text end; a column under the
  // photo with none is the photo's, and checked against its foot below)
  const shortOf = (tops: number[], b: number, caps: number[], holes?: number[]) => tops.reduce((a, t, i) =>
    a + (caps[i] > 0 || t === Math.min(...tops) ? Math.max(0, Math.floor((b - t + 0.01) / pitch) - (holes?.[i] ?? 0)) - caps[i] : 0), 0);
  const level = (tops: number[], holes?: number[]): { lines: Line[]; bottom: number; caps: number[]; short: number } => {
    const got = { lines, ...balance(tops, lines.length, pitch, holes) };
    const spare = capacity(tops, got.bottom, holes) - lines.length;
    if (spare <= 0) return { ...got, short: shortOf(tops, got.bottom, got.caps, holes) };
    const up = capacity(tops, got.bottom - pitch, holes) - lines.length; // negative: lines to lose
    // looser first: the story keeps the height it was planned at
    for (const d of [spare, up].filter((d) => d !== 0)) {
      const ls = withDelta(d);
      if (!ls) continue;
      const b = balance(tops, ls.length, pitch, holes);
      if (capacity(tops, b.bottom, holes) === ls.length) return { lines: ls, ...b, short: 0 };
    }
    return { ...got, short: shortOf(tops, got.bottom, got.caps, holes) };
  };

  // ---- photo options: natural shape, the print desk's rules
  const photo = story.photo ? await sizeOf(story.photo, m) : null;
  // (the widest a small photo still prints sharp: PIB's often come 400-odd pixels
  // wide, the wider spans all passed them over, and 30 Oct's lead printed without one)
  const sharp = photo ? Array.from({ length: cols }, (_, i) => cols - i).find((k) => photo.width / (span(k) / 300) >= leastPpi(k)) ?? 0 : 0;
  const spans = !photo ? [0]
    : photoMode === 1 ? [cols]
    // (no photo in a one-column story: the editor, 30 Oct)
    : cols === 1 ? [0]
    // (a third of a wide story too: a small photo set in a full-width lead, 28 Oct)
    : [...new Set([Math.ceil(cols / 2), cols - 1, cols, Math.max(PHOTO.minCols, Math.floor(cols / 2)), ...(cols >= 6 ? [Math.ceil(cols / 3)] : []), sharp])]
        .filter((k) => k >= PHOTO.minCols && k <= cols).concat(0);
  // the wider layouts may give the picture more of the story -- only a
  // landscape picture: a tall one spread across the story would take it over
  const maxShare = photoMode ? Math.min(0.65, PHOTO.maxShare + 0.2) : PHOTO.maxShare;
  const none = (): Module => ({ story, rank, cols, variant, photoMode, width: w, height: Infinity, elements: [],
                                photoDropped: false, headlineHeight, bodyLines: lines.length, pitch, headSize, displayFill, deckSize, deckFill });
  // (the photos side by side check their own shapes)
  if (photoMode === 1 && (!photo || photo.width / photo.height < 1.25)) return none();

  // (in a box: in from its sides, and down from its top edge as far)
  const dy = boxed ? Math.max(0, inset - GAP.top) : 0;
  const inside = (e: Element): Element => (!inset || e.kind === "path" ? e
    : e.kind === "line" ? { ...e, x1: e.x1 + inset, x2: e.x2 + inset, y1: e.y1 + dy, y2: e.y2 + dy } : { ...e, x: e.x + inset, y: e.y + dy });
  const boxOf = boxed ? { box: { ...(look?.tint ? { fill: look.tint } : {}), ...(look?.border ? { stroke: look.border } : {}) } } : {};

  const words = story.bodies[variant].split(/\s+/).filter(Boolean).length;
  if (photoMode === 2) {
    // (the most photos whose row takes no more of the story than it may: a short article two, not three)
    let pair: { elements: Element[]; bottom: number } | undefined;
    for (const row of await photoRows(story, cols, cursor, m, { colAt, span })) {
      const area = row.elements.reduce((a, e) => a + (e.kind === "image" ? e.width * e.height : 0), 0);
      const { bottom } = level(Array.from({ length: cols }, () => row.bottom));
      if (area <= Math.min(story.exact ? EXACT_SHARE : wordForWord(story) ? 0.8 : maxShare, theirShare(story, words)) * w * Math.max(bottom, row.bottom)) { pair = row; break; }
    }
    if (!pair) return { story, rank, cols, variant, photoMode, width: w, height: Infinity, elements: [], photoDropped: false, headlineHeight: 0, bodyLines: 0, pitch, headSize: 0, displayFill, deckSize, deckFill };
    const tops = Array.from({ length: cols }, () => pair.bottom);
    const { lines: body, bottom, caps, short } = level(tops);
    const out: Element[] = [...pair.elements];
    let li = 0;
    tops.forEach((top, i) => {
      const take = body.slice(li, li + caps[i]);
      li += take.length;
      if (!take.length) return;
      out.push(...columnElements(take, `${aid}-c${i}`, aid, { x: colAt(i), y: top, w: colW, h: bottom - top },
                                 BODY.size, pitch, m.isLegacy(BODY.font)));
    });
    const height = Math.max(bottom, pair.bottom);
    // (a customer's photos are what he paid for: they may take more of his article, 3 Nov)
    if (pair.elements.reduce((a, e) => a + (e.kind === "image" ? e.width * e.height : 0), 0) > (story.exact ? EXACT_SHARE : wordForWord(story) ? 0.8 : maxShare) * w * height) {
      return { story, rank, cols, variant, photoMode, width: w, height: Infinity, elements: [], photoDropped: false, headlineHeight: 0, bodyLines: 0, pitch, headSize: 0, displayFill, deckSize, deckFill };
    }
    return { ...boxOf, story, rank, cols, variant, photoMode, width: w + 2 * inset, height: height + inset + dy,
             elements: [...els, ...out].map(inside), photoDropped: false,
             headlineHeight: headlineHeight + dy, bodyLines: body.length, pitch, headSize, displayFill, deckSize, deckFill, short };
  }

  let best: { elements: Element[]; height: number; k: number; lines: number; short: number } | null = null;
  // (a customer's photo: first only where it takes no more of his article than it may; at none, as before)
  const most = theirShare(story, words);
  for (const strict of photo && Number.isFinite(most) ? [true, false] : [false]) {
  // (none small enough: the narrowest that works -- 15 Nov, a 95-word article's tall photo three columns wide)
  for (const k of strict || !Number.isFinite(most) ? spans : [...spans].sort((x, y) => (x || 99) - (y || 99))) {
    if (strict && !k) continue;
    const out: Element[] = [];
    let photoFoot = cursor; // the foot of the photo (and its caption)
    let photoBottom = cursor; // where the columns under it start
    if (k && photo) {
      const pw = span(k);
      const ph = pw * photo.height / photo.width; // natural shape: nothing cropped
      // (a customer's photo prints even small or a little soft when no width is sharp: it's what he paid for -- the newsroom warns of a small one)
      const theirs = wordForWord(story);
      if (ph < PHOTO.minHeight && !theirs) continue; // a postage stamp
      if (photo.width / (pw / 300) < (theirs && !sharp ? PHOTO.minPpi * 0.6 : leastPpi(k))) continue; // would print soft
      const px = photoLeft ? 0 : w - pw;
      const img: ImageElement = { id: `${aid}-photo`, kind: "image", articleId: aid, x: r1(px), y: r1(cursor),
                                  width: r1(pw), height: r1(ph), url: story.photo!, fit: "cover" };
      out.push(img);
      photoFoot = cursor + ph;
      const caption = text.caption.trim();
      let captionEls: TextElement[] = [];
      if (caption) {
        const [cl] = await m.breakLines([{ paras: [caption], width: pw, font: CAPTION.font, size: CAPTION.size, safety: DISPLAY_SAFETY }]);
        const st = await stackLines(m, cl, `${aid}-cap`, aid, px, photoFoot + GAP.afterPhoto, pw, CAPTION.font, CAPTION.size, CAPTION.pitch);
        captionEls = st.elements.map((e) => ({ ...e, align: "center" as const }) as TextElement);
        photoFoot = st.bottom;
      }
      // the columns under the photo start a whole number of lines below the
      // others, so every column's lines share one grid and end level: the
      // photo cropped by up to a line to get there (text tight under it),
      // else -- a crop past the desk's limit -- the columns a line lower
      const raw = photoFoot + (caption ? GAP.afterCaption : GAP.afterPhoto) - cursor;
      const down = Math.floor(raw / pitch + 0.001) * pitch;
      const cut = raw - down;
      // (only a sliver: 17 Nov, 5% off a round emblem cut its rim -- a picture's edges are often its words or
      // its frame; the columns under it start a line lower instead)
      if (cut > 0.01 && down > 0 && ph - cut >= Math.max(PHOTO.minHeight, ph * (1 - Math.min(PHOTO.maxCrop, SNAP_CROP)))) {
        img.height = r1(ph - cut);
        captionEls = captionEls.map((e) => ({ ...e, y: r1(e.y - cut) }));
        photoFoot -= cut;
        photoBottom = cursor + down;
      } else photoBottom = cursor + Math.ceil(raw / pitch - 0.001) * pitch;
      out.push(...captionEls);
    }
    // columns under the photo start below it; the rest right under the header
    const under = Array.from({ length: columns }, (_, i) => (k && (photoLeft ? i < k : i >= cols - k) ? photoBottom : cursor));
    // (the sub-heading's box over the two columns away from a side photo: the first two, or the last two
    // when the photo is on the left)
    const q0 = photoLeft && k && k < cols ? columns - 2 : 0;
    const inQuote = (i: number) => i >= q0 && i < q0 + 2;
    // the sub-heading's box over the first two columns: at the top of their text, the columns
    // starting under it on the lines' grid, or in their middle, taking whole lines from each --
    // only where the two start level (a side photo over one of them would leave a hole beside it)
    if (quote && under[q0] !== under[q0 + 1]) continue;
    const boxLines = quote ? Math.ceil((quote.height + (deckBox === "top" ? 1 : 2) * GAP.afterDeck) / pitch - 0.001) : 0;
    const tops = quote && deckBox === "top" ? under.map((t, i) => (inQuote(i) ? t + boxLines * pitch : t)) : under;
    const holes = quote && deckBox === "middle" ? under.map((_, i) => (inQuote(i) ? boxLines : 0)) : undefined;
    const { lines: body, bottom, caps, short } = level(tops, holes);
    const height = Math.max(bottom, k ? photoFoot : cursor);
    // (a real piece of text under the box; in the middle, above it and under it)
    let above = 0;
    if (quote && deckBox === "top" && caps.slice(q0, q0 + 2).some((c) => c < BY_BOX)) continue;
    if (quote && deckBox === "middle") {
      above = Math.round((Math.floor((bottom - under[q0] + 0.01) / pitch) - boxLines) / 2);
      if (above < BY_BOX || Math.min(caps[q0], caps[q0 + 1]) - above < BY_BOX) continue;
    }
    // (a customer's article always shows its photo, however short its text)
    if (k && photo && !Number.isFinite(most) && span(k) * (span(k) * photo.height / photo.width) > maxShare * w * height) continue;
    if (strict && k && photo && span(k) * (photoFoot - cursor) > most * w * height) continue;
    // the text beside a photo must reach (about) its foot: a photo taller
    // than its story's text leaves a hole beside it -- try a smaller one
    if (k && k < cols && photoFoot - bottom > 1.5 * pitch) continue;
    // the columns under a side photo hold a real piece of text or none: a line in
    // each, a sentence broken across them, looked like a stray line (30 Oct)
    if (k && k < cols && (photoLeft ? caps.slice(0, k) : caps.slice(cols - k)).some((c) => c > 0 && c < UNDER_PHOTO)) continue;
    let li = 0;
    tops.forEach((top, i) => {
      const take = body.slice(li, li + caps[i]);
      li += take.length;
      if (!take.length) return;
      const f: Frame = { x: colAt(i), y: top, w: measure, h: bottom - top };
      const set = columnElements(take, `${aid}-c${i}`, aid, f, BODY.size, pitch, m.isLegacy(BODY.font));
      // (the lines after the box's place in the middle: moved down under it)
      const hole = holes?.[i] ?? 0;
      out.push(...(hole ? set.map((e, j) => (j >= above ? { ...e, y: r1(e.y + hole * pitch) } : e)) : set));
    });
    if (quote) out.push(...place(quote.elements, colAt(q0), deckBox === "top" ? under[q0] : under[q0] + above * pitch + (boxLines * pitch - quote.height) / 2));
    best = { elements: out, height, k, lines: body.length, short };
    break; // spans are in order of preference
  }
  if (best) break;
  }
  if (!best) {
    // (no room for the sub-heading's box at this width: on its ground under the headline instead)
    if (deckBox && look) return build({ ...story, look: { ...look, deck: "band" } }, rank, cols, variant, m, photoMode, pitch, head);
    // a wide layout that the photo rules don't allow: not an option
    return { story, rank, cols, variant, photoMode, width: w, height: Infinity, elements: [], photoDropped: false, headlineHeight, bodyLines: lines.length, pitch, headSize, displayFill, deckSize, deckFill };
  }

  // the editor's column: a black bar with rounded ends across its frame, the title white and italic
  let banner: Element[] = [];
  if (ribbon) {
    const edge = 1.5 * PT, rw = spanWidth(cols) - 2 * edge;
    const font = profile.editorial.columnTitleFont ?? HEADLINE.font;
    const { lines: set, size } = await fitLines(m, profile.editorial.columnTitle!, rw * 0.84, font, ribbon * 0.74, ribbon * 0.5, 1);
    const st = await stackLines(m, set, `${aid}-k-title`, aid, rw * 0.08, edge + (ribbon - size * 1.2) / 2, rw * 0.84, font, size, size * 1.2);
    banner = [{ id: `${aid}-k-ribbon`, kind: "rect", articleId: aid, x: edge, y: edge, width: rw, height: ribbon, fill: INK, radius: ribbon * 0.3 },
              // (thickened: the font's own bold italic printed lighter than the paper's title, 30 Oct)
              ...st.elements.map((e) => (e.kind === "text" ? { ...e, color: "#ffffff", align: "left" as const, thicken: 0.6 * PT } : e))];
  }
  return {
    ...boxOf,
    story, rank, cols, variant, photoMode, width: w + 2 * inset, height: best.height + inset + dy,
    elements: [...banner, ...[...els, ...best.elements].map(inside)],
    photoDropped: !!photo && best.k === 0,
    headlineHeight: headlineHeight + dy, bodyLines: best.lines, pitch, headSize, displayFill, deckSize, deckFill, short: best.short,
  };
}
