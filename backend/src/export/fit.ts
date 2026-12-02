// A copy's paper's design fitted to the copy's pages (the developer, 3 Dec: "when i upload a design, it
// automatically checks the dimensions and if the overlapping occurs, it resizes the design"). Gandhinagar
// Galax's was drawn on a 400 x 540 mm page, its title, headers and footer the width of Capital Kranti's
// with 5 and 7.5 mm more round them; scaled down to the paper's page, its title ran into the stories and
// its footer went under them. So:
// - a design larger than the paper is trimmed to it, nothing scaled: everything on it kept on the page
//   and, as far as it can be, its titles clear of the stories and its footer under them;
// - a title (or page header) that still reaches the stories is lifted to end 2 mm above them, and made
//   smaller only as far as the page's top won't let it rise;
// - a footer on the last page reaching up into the stories is lowered, or made smaller, the same way;
// - a front page's title ending well above the stories has its name made larger to fill the gap, what's
//   under the name moved down with it, the stories' room left as it is (the developer, 3 Dec: "can't you
//   extend the title instead? don't touch the layout": Patnagar Prabhat's ended 12.5 mm above them).
// The design's file is kept as it was; it's fitted each time it's laid (export/designs.ts).
import type { PDFDocument, PDFPage } from "pdf-lib";
import { bandOf } from "../chrome/chrome.ts";
import { marks, type Mark } from "./reach.ts";

const MM = 72 / 25.4;
/** A title ends this far above the stories (as the other papers' do). */
const CLEAR = 2 * MM;
/** A front page's title ending further than this above that line has its name made larger. */
const GAP = 3 * MM;
/** A name is this tall at the least (smaller marks are lines of text, not a paper's name). */
const NAME = 8 * MM;
/** A name is made larger by half at the most. */
const GROW = 1.5;
/** A footer starts this far below them. */
const UNDER = 1 * MM;
/** The least room a title or footer keeps from the page's edge. */
const EDGE = 3 * MM;
/** Marks this near each other are one title, or one footer. */
const JOINED = 6 * MM;

/** Where a design page is drawn: drawPage's box, in the copy page's points from its foot. */
export interface Place { x: number; y: number; width: number; height: number }
/** The stories' room on a copy page, points from its top; the last page has the paper's footer. */
export interface Room { top: number; bottom: number; first: boolean; last: boolean }
/** A band across the copy page (points from its top) and where the design is drawn in it. */
export interface Piece { place: Place; top: number; bottom: number }
/** What fitting does to a design, for the newsroom to say: its page trimmed (from its size, mm), its
 * title lifted or made smaller, its footer lowered or made smaller, its front page's name made larger.
 * `v`: the fitting it was reckoned with (designs reckoned with an older one are reckoned again). */
export interface Fitted {
  trimmed?: [number, number]; title?: "lifted" | "smaller"; footer?: "lowered" | "smaller"; larger?: boolean; v?: number;
}
export const FIT_VERSION = 2;

/** Copy page `n` of `total`'s room for its stories, the page `H` points tall. */
export function roomOf(n: number, total: number, H: number): Room {
  const band = bandOf(n, total);
  const k = H / band.page.height;
  return { top: band.top * k, bottom: band.bottom * k, first: n === 1, last: n === total };
}

const union = (a: Mark, b: Mark): Mark => ({
  top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom), left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
});
// (not a frame round the page, or a band down its side: a title and a footer are strips across it)
const parts = (ms: Mark[], H: number) => ms.filter((m) => m.bottom - m.top < H / 4 && m.bottom > 0 && m.top < H);

/** A page's title (or header): its marks from the top down, each starting near what's above it. */
function headOf(ms: Mark[], H: number): Mark | null {
  const xs = parts(ms, H).sort((a, b) => a.top - b.top);
  if (!xs.length || xs[0].top > H / 4) return null;
  let h = xs[0];
  for (const m of xs.slice(1)) {
    if (m.top > h.bottom + JOINED) break;
    h = union(h, m);
  }
  return h.bottom < H / 2 ? h : null;
}

/** A page's footer: its marks from the foot up, each ending near what's below it. */
function footOf(ms: Mark[], H: number): Mark | null {
  const xs = parts(ms, H).sort((a, b) => b.bottom - a.bottom);
  if (!xs.length || xs[0].bottom < (3 * H) / 4) return null;
  let f = xs[0];
  for (const m of xs.slice(1)) {
    if (m.bottom < f.top - JOINED) break;
    f = union(f, m);
  }
  return f.top > H / 2 ? f : null;
}

const pick = (lo: number, hi: number, want: number) => Math.min(hi, Math.max(lo, want));

/** How a design larger than the W x H paper is trimmed to it: what's cut off its left and its top
 * (points), its middle kept where nothing says otherwise. Null: it isn't larger (or its pages differ, or
 * can't be read, or what's on them is larger than the paper), and it's scaled to the page as before.
 * `rooms`: each design page's copy page's room. */
export function trimOf(src: PDFDocument, W: number, H: number, rooms: Room[]): { dx: number; dy: number } | null {
  const pages = src.getPages();
  if (!pages.length) return null;
  const boxes = pages.map((p) => p.getCropBox());
  const { width: aw, height: ah } = boxes[0];
  if (boxes.some((b) => Math.abs(b.width - aw) > MM || Math.abs(b.height - ah) > MM)) return null;
  if (aw < W - MM || ah < H - MM || (aw <= W + MM && ah <= H + MM)) return null;
  // (everything kept on the page; a text's right edge is only reckoned, so only its left counts)
  const hard = { x0: 0, x1: Math.max(0, aw - W), y0: 0, y1: Math.max(0, ah - H) };
  // (the titles clear of the stories, the footer under them)
  let lo = -Infinity, hi = Infinity;
  for (const [i, p] of pages.entries()) {
    const all = marks(p);
    if (!all) return null;
    // (what runs off the page, or is larger than the paper -- a white box under it all -- is let go)
    const ms = all
      .map((m) => ({ ...m, top: Math.max(0, m.top), bottom: Math.min(ah, m.bottom), left: Math.max(0, m.left), right: Math.min(aw, m.right) }))
      .filter((m) => m.bottom > m.top - 0.01 && m.right > m.left - 0.01 && m.right - m.left <= W && m.bottom - m.top <= H);
    for (const m of ms) {
      hard.x1 = Math.min(hard.x1, m.left);
      if (!m.text) hard.x0 = Math.max(hard.x0, m.right - W);
      hard.y0 = Math.max(hard.y0, m.bottom - H);
      // (a text's top reckoned at its size above the line, more than its letters rise: Gandhinagar Galax's
      // title letters reach 0.75 of it, and 0.8 is kept)
      hard.y1 = Math.min(hard.y1, m.text ? m.bottom - (1.1 * (m.bottom - m.top)) / 1.3 : m.top);
    }
    const room = rooms[i] ?? rooms.at(-1)!;
    const h = headOf(ms, ah);
    if (h) lo = Math.max(lo, h.bottom - (room.top - CLEAR));
    const f = room.last ? footOf(ms, ah) : null;
    if (f) hi = Math.min(hi, f.top - (room.bottom + UNDER));
  }
  if (hard.x0 > hard.x1 + 0.01 || hard.y0 > hard.y1 + 0.01) return null;
  // (where the titles and the footer can't both be clear, halfway between: the fitting does the rest)
  const ylo = Math.max(hard.y0, lo), yhi = Math.min(hard.y1, hi);
  const between = Number.isFinite(lo) && Number.isFinite(hi) ? (lo + hi) / 2 : Number.isFinite(lo) ? lo : Number.isFinite(hi) ? hi : (ah - H) / 2;
  const dy = ylo <= yhi ? pick(ylo, yhi, (ah - H) / 2) : pick(hard.y0, hard.y1, between);
  return { dx: pick(hard.x0, hard.x1, (aw - W) / 2), dy };
}

/** A design page laid whole on the W x H page: trimmed (`trim`), else scaled to it as it always was --
 * stretched to the page if it's the page's shape, else fitted in from the top. */
export function placeOf(box: { width: number; height: number }, W: number, H: number, trim: { dx: number; dy: number } | null): Place {
  if (trim) return { x: -trim.dx, y: H - box.height + trim.dy, width: box.width, height: box.height };
  const full = Math.abs(box.width / box.height - W / H) < 0.03;
  const s = full ? H / box.height : Math.min(W / box.width, H / box.height);
  return full ? { x: 0, y: 0, width: W, height: H } : { x: (W - box.width * s) / 2, y: H - box.height * s, width: box.width * s, height: box.height * s };
}

/** `p` made `f` times its size about the point (ax, ay). */
const scaleAbout = (p: Place, ax: number, ay: number, f: number): Place =>
  ({ x: ax + (p.x - ax) * f, y: ay + (p.y - ay) * f, width: p.width * f, height: p.height * f });

/** A front page's title that ends more than GAP above the stories, its name made larger to fill the
 * gap: the band across the page the name stands in drawn `f` times its size about the name's middle,
 * what's above it as it was, what's below it moved down as far as the name grew. Null where that can't be
 * done cleanly: no name (a mark NAME tall), something beside the name reaching above or below it, or
 * the name already near the page's sides. `on`: the design's marks where `base` lays them. */
function grown(on: Mark[], W: number, H: number, room: Room, base: Place): Piece[] | null {
  const head = on.filter((m) => m.top < room.top && m.bottom > 0 && m.bottom - m.top < H / 4);
  if (!head.length) return null;
  const gap = room.top - CLEAR - Math.max(...head.map((m) => m.bottom));
  if (gap < GAP) return null;
  // (the name: the tallest mark, with what stands beside it -- each of its letters, a line by it)
  const tallest = head.reduce((a, b) => (b.bottom - b.top > a.bottom - a.top ? b : a));
  if (tallest.bottom - tallest.top < NAME) return null;
  let name = tallest, group: Mark[] = [];
  for (let n = -1; n !== group.length; ) {
    n = group.length;
    group = head.filter((m) => Math.min(m.bottom, name.bottom) - Math.max(m.top, name.top) >= 0.5 * (m.bottom - m.top));
    name = group.reduce(union, tallest);
  }
  const rest = head.filter((m) => !group.includes(m));
  const above = rest.filter((m) => m.bottom <= name.top), below = rest.filter((m) => m.top >= name.bottom);
  if (above.length + below.length < rest.length) return null;
  const b0 = (Math.max(0, ...above.map((m) => m.bottom)) + name.top) / 2;
  const b1 = below.length ? (name.bottom + Math.min(...below.map((m) => m.top))) / 2 : name.bottom + 1 * MM;
  // (nothing else crosses the band: a frame round the page, a rule down its side)
  if (on.some((m) => !group.includes(m) && m.top < b1 && m.bottom > b0)) return null;
  // (the name kept EDGE from the page's sides)
  const cx = (name.left + name.right) / 2;
  let f = Math.min(GROW, 1 + gap / (b1 - b0));
  for (const m of group) {
    if (m.left < cx) f = Math.min(f, (cx - EDGE) / (cx - m.left));
    if (m.right > cx) f = Math.min(f, (W - EDGE - cx) / (m.right - cx));
  }
  if (f < 1.03) return null;
  const grew = (f - 1) * (b1 - b0);
  return [
    { place: base, top: 0, bottom: b0 },
    { place: scaleAbout(base, cx, H - b0, f), top: b0, bottom: b1 + grew },
    { place: { ...base, y: base.y - grew }, top: b1 + grew, bottom: room.top },
  ];
}

/** Where design page `from` is drawn on a W x H copy page with `room` for its stories: in the bands above
 * them (`head`, the band's top to its bottom) and below them (`foot`), and what was done to it. */
export function fitPage(from: PDFPage, W: number, H: number, room: Room, trim: { dx: number; dy: number } | null):
  { head: Piece[]; foot: Place; fitted: Fitted } {
  const box = from.getCropBox();
  const base = placeOf(box, W, H, trim);
  const fitted: Fitted = {};
  let head = base, foot = base;
  const whole = (p: Place): Piece[] => [{ place: p, top: 0, bottom: room.top }];
  const ms = marks(from);
  if (!ms) return { head: whole(head), foot, fitted };
  const sx = base.width / box.width, sy = base.height / box.height, top0 = H - (base.y + base.height);
  const on = ms.map((m) => ({ ...m, top: top0 + m.top * sy, bottom: top0 + m.bottom * sy, left: base.x + m.left * sx, right: base.x + m.right * sx }));
  const h = headOf(on, H);
  if (h && h.bottom > room.top) {
    const want = room.top - CLEAR;
    const need = h.bottom - want;
    const lift = Math.max(0, Math.min(need, h.top - EDGE));
    const top = h.top - lift;
    const f = lift >= need - 0.01 ? 1 : (want - top) / (h.bottom - lift - top);
    if (f > 0.2) {
      head = scaleAbout({ ...base, y: base.y + lift }, W / 2, H - top, f);
      fitted.title = f < 1 ? "smaller" : "lifted";
    }
  }
  const ft = room.last ? footOf(on, H) : null;
  if (ft && ft.top < room.bottom) {
    const want = room.bottom + UNDER;
    const need = want - ft.top;
    const drop = Math.max(0, Math.min(need, H - EDGE - ft.bottom));
    const bottom = ft.bottom + drop;
    const f = drop >= need - 0.01 ? 1 : (bottom - want) / (bottom - (ft.top + drop));
    if (f > 0.2) {
      foot = scaleAbout({ ...base, y: base.y - drop }, W / 2, H - bottom, f);
      fitted.footer = f < 1 ? "smaller" : "lowered";
    }
  }
  const pieces = room.first && !fitted.title ? grown(on, W, H, room, base) : null;
  if (pieces) fitted.larger = true;
  return { head: pieces ?? whole(head), foot, fitted };
}

/** What fitting does to design `src` on a W x H paper of its own number of pages: for the newsroom. */
export function fittedOf(src: PDFDocument, W: number, H: number): Fitted {
  const pages = src.getPages();
  const rooms = pages.map((_, j) => roomOf(j + 1, pages.length, H));
  const trim = trimOf(src, W, H, rooms);
  const out: Fitted = { v: FIT_VERSION };
  if (trim) {
    const b = pages[0].getCropBox();
    out.trimmed = [Math.round(b.width / MM), Math.round(b.height / MM)];
  }
  for (const [j, p] of pages.entries()) {
    const { fitted } = fitPage(p, W, H, rooms[j], trim);
    if (fitted.title && out.title !== "smaller") out.title = fitted.title;
    if (fitted.footer && out.footer !== "smaller") out.footer = fitted.footer;
    if (fitted.larger) out.larger = true;
  }
  return out;
}
