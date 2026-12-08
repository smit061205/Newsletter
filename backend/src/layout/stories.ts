// The day's stories before they're laid out: editors' text changes applied,
// duplicates (the same event released twice) dropped, related stories told
// apart, and the stand-in ads for days with no bookings.
import { readFileSync } from "node:fs";
import { profile, profilePath } from "../profile.ts";
import type { Ad, Edit, Story } from "../store.ts";

/** The reference issue's ads, as bookings for `date` (stand-ins until real
 * bookings are uploaded): each creative cut cleanly from the source by
 * scripts/mock_backend/chrome_assets.py, on the page it was printed on. */
export function referenceAds(date: string): Ad[] {
  const template = JSON.parse(readFileSync(profilePath(profile.chrome), "utf8")) as
    { ads: { id: string; page: number; x: number; y: number; width: number; height: number; url: string }[] };
  // their sizes, not their 8 August positions: the layout places them
  return template.ads.map((a) => ({ ...a, date, pinned: false }));
}

/** Ads stored as stand-ins before they became movable keep moving; a stand-in
 * since taken out of the reference set (its art in /chrome/ads/) is dropped. */
export function standInsMovable(ads: Ad[]): Ad[] {
  const ids = new Set(referenceAds("").map((a) => a.id));
  return ads.filter((a) => ids.has(a.id) || !a.url.startsWith("/chrome/ads/"))
    .map((a) => (a.pinned === undefined && ids.has(a.id) ? { ...a, pinned: false } : a));
}

/** Share of words two stories have in common (headline and opening). */
export function similarity(a: Story, b: Story): number {
  const words = (s: Story) => new Set((s.headline + " " + s.bodies.long.slice(0, 600)).split(/\s+/).filter((w) => w.length > 2));
  const wa = words(a), wb = words(b);
  let common = 0;
  for (const w of wa) if (wb.has(w)) common++;
  return common / Math.max(1, Math.min(wa.size, wb.size));
}
/** Two releases about the same event (the department's and the Chief
 * Minister's Office's, say): keep one. */
const sameEvent = (a: Story, b: Story) => similarity(a, b) > 0.6;
/** Related stories (the same trip, the same visitor) go on different pages. */
export const related = (a: Story, b: Story) => similarity(a, b) > 0.2;

/** A story the editor sent (his Telegram news, a copy's fixed article: store.alwaysPrinted). */
const sentByEditor = (s: Story) => !!s.source && (s.source.startsWith("telegram:") || s.source.startsWith("fixed:") || s.source.startsWith("given:"));

export function dedupe(stories: Story[]): Story[] {
  const kept: Story[] = [];
  // (what the editor sent is the report kept: his news is the paper's own source, 2 Nov)
  for (const s of [...stories].sort((a, b) => Number(sentByEditor(b)) - Number(sentByEditor(a)) || Number(!!b.photo) - Number(!!a.photo) || b.bodies.long.length - a.bodies.long.length)) {
    // (two of his own never: each news he sends prints, 2 Nov)
    const k = kept.findIndex((o) => sameEvent(o, s) && !(sentByEditor(o) && sentByEditor(s)));
    if (k < 0) { kept.push(s); continue; }
    // (the report kept takes the other's photo when it has none)
    if (!kept[k].photo && s.photo) kept[k] = { ...kept[k], photo: s.photo, photos: s.photos ?? [s.photo], caption: s.caption };
  }
  const by = new Map(kept.map((s) => [s.id, s]));
  return stories.flatMap((s) => by.get(s.id) ?? []);
}

/** The same news reported more than once (`same` says which): the best report
 * stays, given another's photo if it has none, the others go. An editor's own
 * choice (`fixed`) is never taken out. */
export function oneReportOfEach(pool: Story[], same: (a: Story, b: Story) => boolean, fixed: (s: Story) => boolean):
  { kept: Story[]; twins: Story[]; twinsOf: Map<string, Story[]> } {
  const kept: Story[] = [], twins: Story[] = [];
  const twinsOf = new Map<string, Story[]>();
  const best = [...pool].sort((a, b) => Number(fixed(b)) - Number(fixed(a)) || a.priority - b.priority || Number(!a.photo) - Number(!b.photo)
                                        || b.bodies.long.length - a.bodies.long.length);
  for (const s of best) {
    const k = kept.findIndex((o) => same(o, s));
    if (k < 0 || fixed(s)) { kept.push(s); continue; }
    if (!kept[k].photo && s.photo) kept[k] = { ...kept[k], photo: s.photo, photos: s.photos ?? [s.photo], caption: s.caption };
    twins.push(s);
    twinsOf.set(kept[k].id, [...(twinsOf.get(kept[k].id) ?? []), s]);
  }
  const by = new Map(kept.map((s) => [s.id, s]));
  return { kept: pool.flatMap((s) => by.get(s.id) ?? []), twins, twinsOf };
}

const scriptShare = (s: string, re: RegExp) => (s.match(re)?.length ?? 0) / Math.max(1, s.replace(/\s/g, "").length);
/** Is this story in the paper's own language? */
export function inPaperLanguage(s: Story): boolean {
  const text = s.headline + s.bodies.long;
  switch (profile.language.lang) {
    case "gu": return scriptShare(text, /[઀-૿]/g) > 0.5;
    case "ur": return scriptShare(text, /[؀-ۿ]/g) > 0.5;
    case "hi": return scriptShare(text, /[ऀ-ॿ]/g) > 0.5;
    default: return scriptShare(text, /[A-Za-z]/g) > 0.5;
  }
}

/** Letters of another Indian or Arabic script than the paper's (a translation that spelled
 * a name in Hindi letters inside Urdu: "جाधو", 5 Nov); none for an English paper. */
export function foreignLetters(text: string): string[] {
  const own: Record<string, RegExp> = { gu: /[઀-૿]/, ur: /[؀-ۿ]/, hi: /[ऀ-ॿ]/ };
  const mine = own[profile.language.lang];
  if (!mine) return [];
  return [...new Set(text.match(/[ऀ-ॿ઀-૿؀-ۿ]/g) ?? [])].filter((c) => !mine.test(c));
}

/** Story text an editor changed wins over the generated one. */
export function applyTextEdits(stories: Story[], edits: Edit[]): Story[] {
  return stories.map((s) => {
    const mine = edits.filter((e) => e.storyId === s.id);
    if (!mine.length) return s;
    const out: Story = { ...s, bodies: { ...s.bodies } };
    for (const { change } of mine) {
      if (typeof change.headline === "string") out.headline = change.headline;
      if (typeof change.kicker === "string") out.kicker = change.kicker;
      if (typeof change.deck === "string") out.deck = change.deck;
      if (typeof change.caption === "string") out.caption = change.caption;
      if (typeof change.photo === "string" || change.photo === null) out.photo = change.photo as string | null;
      if (typeof change.body === "string") out.bodies = { long: change.body, medium: change.body, short: change.body };
      if (typeof change.priority === "number" && change.priority >= 1 && change.priority <= 5) out.priority = Math.round(change.priority);
      if (typeof change.fullWidth === "boolean") out.fullWidth = change.fullWidth;
      if (typeof change.front === "boolean") out.front = change.front;
    }
    return out;
  });
}

/** The stories an editor left out: each one's latest drop (true) or restore (false) wins. */
export function droppedBy(edits: Edit[]): Set<string> {
  const state = new Map<string, boolean>();
  for (const e of edits) if (typeof e.change.drop === "boolean") state.set(e.storyId, e.change.drop);
  return new Set([...state].filter(([, d]) => d).map(([id]) => id));
}
