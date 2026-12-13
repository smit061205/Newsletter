// Builds one day's issue end to end: chrome for every page, the day's ads,
// the planner's stories; validated against the render contract, checked with
// the frontend's own plotter (no text may overflow or run into anything),
// saved as a draft, and printed to PDF.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { IssueRenderSchema, type Element, type IssueRender, type TextElement } from "@ck/shared/contract";
import { printIssue } from "@ck/shared/pdf";
import { assetFile, OUT_DIR, outName, PLOT_ORIGIN } from "./config.ts";
import { chromeFor, printedDate } from "./chrome/chrome.ts";
import { Measurer } from "./layout/measure.ts";

import { planDay, type PlanEntry } from "./editorial/plan.ts";
import { newsOverlap } from "./editorial/translate.ts";
import { preflight } from "./export/preflight.ts";
import { cmapCoverage } from "./fonts/cmap.ts";
import { reviewPages } from "./editorial/review.ts";
import { checkPlaced } from "./editorial/facts.ts";
import { repairFacts } from "./editorial/repair.ts";
import { fitCalls, isSpeechText, numbersNotIn, paragraphs, speechTwin, writeDeck } from "./editorial/rewrite.ts";
import type { FillerCount } from "./layout/fit.ts";
import { layOut, type EnginePage, type EngineResult } from "./layout/engine.ts";
import { headlineHeavy, outranks, Packer, tombstoned, type PagePlan } from "./layout/pack.ts";
import { lettersLost, removed } from "./layout/text.ts";
import { applyTextEdits, dedupe, droppedBy, inPaperLanguage, oneReportOfEach, referenceAds, standInsMovable } from "./layout/stories.ts";
import { arrangeAds } from "./layout/ads.ts";
import { findGaps } from "./layout/occupancy.ts";
import { styleChecks } from "./layout/style.ts";
import { buildFingerprint } from "./fingerprint.ts";
import { acquireBrowser, releaseBrowser } from "./browser.ts";
import { neverSharp, place, spanWidth } from "./layout/module.ts";
import { birthdayCard, type Mla } from "./editorial/birthdays.ts";
import { imageSize } from "./ingest/pib.ts";
import { DPI, FACES, FONTS, FRONT_MOST, GRID, MAX_STORY_COLS, PAGE } from "./layout/typography.ts";
import { profile } from "./profile.ts";
import { wordCount } from "./editorial/quality.ts";
import { paperArticleStories } from "./editorial/articles.ts";
import { alwaysPrinted, isAavtikal, newsDay, sectionsDay, storyIdOf, wordForWord, type Progress, type Store, type Story } from "./store.ts";
import { government, negative } from "./editorial/grim.ts";
import { aboutText, companies, companyIn, companyLimits } from "./editorial/companies.ts";

type Opts = { log: (s: string) => void; issueNumber?: number; pages?: number; noReview?: boolean;
  /** the page review left to run after the paper is saved (reviewLater): the paper is ready a minute sooner */
  reviewLater?: boolean;
  /** another arrangement of the same day (a repair after a layout check failed): 0 the day's own */
  seedShift?: number;
  /** a paper that failed its checks laid out again another way (pipeline.ts; layout/engine.ts mend) */
  mend?: { narrowLead?: boolean };
  /** a repair: the last try's pages that passed, kept as they are; only the others are laid out */
  keep?: Map<number, EnginePage>;
              /** how far the build has got: planning the pages, finishing each, checking (pipeline.ts) */
              progress?: (p: Progress) => void;
              /** page images even when the fonts may be served (tests read them) */
              images?: boolean;
              /** one of the day's copies (editorial/copies.ts): laid out afresh, never saved as the day's issue */
              copy?: CopyOpts;
              /** the 8-page paper (the editor, 3 Nov): the day's pages as laid out, then its section pages; never saved as the day's issue */
              sections?: SectionsOpts };

/** The 8-page paper: the day's paper's pages, its last laid out again as an inside page, then a page for each section. */
export interface SectionsOpts {
  /** the day's paper's pages, as laid out: all but the last kept as they are */
  base: (EnginePage | null)[];
  /** the section pages' stories (editorial/sections.ts), each with its section */
  stories: Story[];
  /** where its PDF goes */
  pdfPath: string;
  /** one of the day's copies (editorial/copies.ts): its pages' tops and feet left for its paper's design */
  blank?: boolean;
}

/** A copy of the day's paper: its stories in other places, reworded, its
 * masthead, page headers and footer left empty for the paper's own. */
/** The fewest words a front-page lead has (a lead's headline over less is top-heavy). */
const LEAD_WORDS = 250;
/** The fewest words of a customer's article leading a copy: it prints as given, never written longer
 * (the developer, 17 Nov: on 14 Nov only 4 stories could lead 8 copies; his 213- and 227-word articles
 * with large photos may) */
const ARTICLE_LEAD_WORDS = 200;
/** A story's release this much longer than its text, at the least, to write it longer for a lead (editorial/ladder.ts's) */
const MORE_IN_RELEASE = 1.25;
/** The fewest words of a story written longer to lead a copy (a brief isn't stretched into a lead). */
const MIN_WORDS_FOR_LEAD = 150;
/** The day's best stories for the editor's column a copy takes its turn of (14 Nov). */
const COLUMN_TURNS = 4;
/** How many of the day's stories, most important first, are checked before the layout (a paper prints 20 to 30). */
const FACTS_AHEAD = 30;
/** A translated paper's stories put into its language this many at a time, until its pages have enough. */
const TRANSLATE_BATCH = 10;
/** Under this a story is a short item, ranked below the day's ordinary stories (set as a brief). */
const SHORT_WORDS = 200;
/** Two reports sharing this much of their opening words and figures are the same
 * news (30 Oct's day: the same news 0.49 and over, different news 0.28 at most). */
const SAME_STORY = 0.4;
/** The fewest words of a story set as the editor's column. */
export const COLUMN_WORDS = 200;
/** The Paper screen's "no editor's column tonight" (10 Dec): an edit that leaves out this id. */
export const NO_COLUMN = "column";
/** The stories whose photo can print sharp at some width (a photo whose size can't be read: yes). */
async function sharpPhotos(pool: Story[]): Promise<Set<string>> {
  const ok = await Promise.all(pool.map(async (s) => {
    if (!s.photo) return false;
    try {
      const size = imageSize(new Uint8Array(await readFile(assetFile(new URL(s.photo, "http://x").pathname))));
      return !size || !neverSharp(size.width);
    } catch { return true; }
  }));
  return new Set(pool.filter((_, i) => ok[i]).map((s) => s.id));
}
/** Letters a story may lose to the fonts (a stray sign) before it's left out (a word in another script). */
const LOST_MOST = 3;
/** Under a company's logo whose licence asks for a credit. */
const LOGO_CREDIT = "લોગો: ";
/** Stories weighed for each page at most, the likeliest first (a page prints 5 to 10). */
const POOL_PER_PAGE = 15;
/** Most important first; of equal rank, one with a photo first (28 Oct: the
 * editor's own pages put a photo with nearly every story), then the longest. */
const byRank = (a: Story, b: Story) => a.priority - b.priority || Number(!a.photo) - Number(!b.photo) || b.bodies.long.length - a.bodies.long.length;

export interface CopyOpts {
  /** a random number in [0, 1), the same every time for the same copy */
  rng: () => number;
  /** how far the stories move: "keepLead" (anywhere, the day's lead stays the
   * front page's), "anywhere" (any story anywhere), "samePage" (each on its page) */
  shuffle: "keepLead" | "anywhere" | "samePage";
  /** each story's page in the day's paper (for "samePage") */
  pageOf: Map<string, number>;
  /** the day's lead story (for "keepLead": the front page's in every copy) */
  lead?: string;
  /** the day's paper's editorial plan: the copy ranks as it did, without asking again
   * (13 Nov: a copy waited two and a half minutes for the AI to rank 109 stories anew, three news
   * items in since the evening paper having changed the day's list, and got no answer) */
  plan?: PlanEntry[];
  /** the stories as this copy words them */
  reword: (pool: Story[]) => Promise<{ pool: Story[]; cost: number }>;
  /** where this copy's PDF goes */
  pdfPath: string;
  /** the copy's number: whose turn it is to lead, and to be the editor's column, and on which page (14 Nov) */
  number?: number;
  /** how many stories further on in turn its lead is: a try whose front page failed takes the next (5 Dec) */
  leadShift?: number;
  /** a folder for its pages as pictures too (a sister paper's, for the newsroom: sister.ts) */
  images?: string;
  /** the store the gap closer caches its length fits in (a reworded body has its own) */
  store?: Store;
  /** the stories come in another language (`reword` translates them): not filtered by language until then */
  translate?: boolean;
  /** articles in this copy, printed word for word with its titles, texts and photos (editorial/copies.ts) */
  extras?: Story[];
  /** the day's stories that are the same news as one of those articles: left out, the article in their place */
  drop?: string[];
  /** the MLAs whose birthday card it carries (editorial/birthdays.ts): its batch asked for it */
  birthday?: Mla[];
  /** this copy's own articles for its editor's column, from the paper's website and not in the day's paper
   * (editorial/copies.ts, 15 Nov): the first that can be set is its column, the others aren't printed;
   * with none that can, its turn of the day's picks */
  column?: Story[];
  /** stories never this copy's editor's column: the day's paper's own (22 Nov: copy 1 printed the day's
   * column again, its own website article not set and the day's first pick next in line) */
  notColumn?: string[];
  /** the day's stories this copy alone may set as its editor's column, best first, after its own website
   * articles (`column`): given, no other story is (editorial/copies.ts: no two copies the same, 28 Nov) */
  columnStories?: string[];
}

/** The editor's Telegram news: a wide photo of the several he sent, where its first is tall (18 Nov: a tall
 * photo took a 116-word item over across 3 columns while four wide ones of the same news waited). */
async function widePhotos(store: Store, date: string, stories: Story[]): Promise<Story[]> {
  const releases = new Map(store.releases(date).filter((r) => r.source === "telegram").map((r) => [storyIdOf(r), r]));
  const tall = async (url: string) => {
    const b = await readFile(assetFile(url)).catch(() => null);
    const size = b && imageSize(new Uint8Array(b));
    return !size || size.height > size.width;
  };
  return Promise.all(stories.map(async (s) => {
    const r = releases.get(s.id);
    if (!r || !s.photo || r.photos.length < 2 || !(await tall(s.photo))) return s;
    for (const p of r.photos) if (p !== s.photo && !(await tall(p))) return { ...s, photo: p };
    return s;
  }));
}

/** His Telegram news sent on an earlier day than the paper's own (IST): outdated, not printed
 * (2 Nov, the editor: the day before's messages printed a day late). Their story ids. */
function outdatedTelegram(store: Store, date: string): Set<string> {
  const cutoff = new Date(`${date}T00:00:00+05:30`).getTime() / 1000;
  const sentAt = new Map(store.inbox().map((x) => [x.id, x.at]));
  return new Set(store.releases(date).filter((r) => r.source === "telegram" && (sentAt.get(r.id - 7_000_000_000) ?? Infinity) < cutoff).map((r) => storyIdOf(r)));
}

/** The sample ads (the paper's own stand-ins for a day with nothing booked) as
 * the editor keeps them: printed at all (setting samplesOn), and which of them
 * not (samplesOff) -- taken out of every paper laid out after, for good. */
export function sampleAdsOf(store: Store) {
  const ids = new Set(referenceAds("").map((a) => a.id));
  const on = store.setting("samplesOn", true);
  const off = new Set(store.setting<string[]>("samplesOff", []));
  return { isSample: (id: string) => ids.has(id), use: (id: string) => on && !off.has(id), on, off };
}

/** Gate 5's word while the page review runs after the paper is saved (reviewSaved). */
export const REVIEW_RUNNING = "the page review is running";

/** The page review of a saved issue, run after it (Opts.reviewLater): its
 * findings and gate 5 written into the stored report, "ready" again from all
 * the gates. Returns the report, or null if there's nothing to review. */
export async function reviewSaved(store: Store, date: string, version: number, log: (s: string) => void = () => {}) {
  const dir = pageImageDir(date);
  const got = store.issueVersion(date, version);
  if (!got) return null;
  const report = got.report as BuildReport;
  const images = Array.from({ length: report.pages }, (_, i) => path.join(dir, `${i + 1}.png`)).filter((f) => existsSync(f));
  const review = images.length ? await reviewPages(images, { log }) : null;
  const confident = (review?.findings ?? []).filter((f) => f.confidence >= 0.8);
  const gate = report.gates.find((g) => g.gate.startsWith("5 "));
  if (gate) {
    gate.pass = !!review && confident.length === 0 && !review.unreviewed.length;
    gate.detail = !review ? "not run (no API key or no page images)"
      : review.unreviewed.length ? `page(s) ${review.unreviewed.join(", ")} not reviewed (the model didn't answer)`
      : confident.map((f) => `p${f.page} ${f.issue} "${f.where.slice(0, 30)}": ${f.note}`).join("; ") || `ok (${review.findings.length} minor note(s))`;
  }
  report.review = review?.findings ?? [];
  report.cost = (report.cost ?? 0) + (review?.cost ?? 0);
  report.ready = report.gates.every((g) => g.pass);
  store.updateReport(date, version, report);
  return report;
}

/** The day's own seed for the layout's choices: the same day, the same paper. */
const seedOf = (date: string) => Number(date.replace(/-/g, "")) % 2 ** 30;

/** Where a day's page images go (served by the API for the website). */
export const pageImageDir = (date: string) => path.join(OUT_DIR, "pages", profile.id, date);

/** A number the editor set for the date the paper carries: the days after count on from it. */
export interface IssueFrom { printed: string; number: number }
/** The date a day's paper carries on its title: the next day's, or the one the editor set for it. */
export const titleDateOf = (store: Store, date: string) => store.setting<string | null>(`titleDate|${date}`, null) ?? printedDate(date);

/** Issue numbers count every day from the profile's reference issue, or from the latest
 * number the editor set by hand on or before the date (the title's "date and અંક", 13 Nov:
 * a day without a paper doesn't take a number, and every day after came out one too high). */
export function issueNumberFor(date: string, store?: Store): number {
  const set = (store?.setting<IssueFrom[]>("issueFrom", []) ?? []).filter((x) => x.printed <= printedDate(date)).sort((a, b) => a.printed.localeCompare(b.printed)).at(-1);
  const { referenceDate, referenceNumber } = set ? { referenceDate: set.printed, referenceNumber: set.number } : profile.issue;
  // (the number of the date it carries: the next day's, for a paper made the evening before)
  const days = Math.round((Date.parse(`${printedDate(date)}T00:00:00Z`) - Date.parse(`${referenceDate}T00:00:00Z`)) / 86_400_000);
  return referenceNumber + days;
}

export interface BuildReport {
  date: string; version: number; issueNumber: number; pages: number;
  /** the planned pages made this paper, not the older design search (Settings, on trial from 1 Nov) */
  modular?: boolean;
  placed: { page: number; story: string; headline: string; variant: string; cols: number; rank: number; source: string }[];
  /** column stretches left empty (taller than 1.5 body lines), pt */
  whiteSpace: { page: number; col: number; height: number; y: number }[];
  leftOut: { story: string; headline: string }[];
  warnings: { page: number; elementId?: string; kind: string; detail: string }[];
  pdf: string;
  /** the inputs and engine this issue was built from (fingerprint.ts) */
  fingerprint: string;
  gates: { gate: string; pass: boolean; detail: string }[];
  ready: boolean;
  /** the page reviewer's findings, for the editor */
  review: { page: number; issue: string; where: string; confidence: number; note: string }[];
  /** OpenRouter spend on this build (length fitting), USD */
  cost: number;
  /** the editorial plan's rank and reason for each story (editorial/plan.ts), for the editor */
  plan: { id: string; rank: number; reason: string }[];
  /** how long each part of the layout took (ms) and the AI length fits it asked
   * for, and the memory the engine and the computer had (MB) -- for making it faster */
  timing?: { preparing?: number; planning: number; fitting: number; print: number; review: number; checks: number; total: number; fits: number;
             engineMb: number; freeMb: number };
  /** spacing and fill measures, and the loosest body lines (for the editor) */
  style: ReturnType<typeof styleChecks>["stats"];
}

/** How much of the day's pages its copy fills at its natural size (1 = all
 * of it, the way buildIssue measures it), and a way to measure a story the
 * day might add -- for the Hindi top-up (editorial/translate.ts), which
 * translates until the copy is enough. close() when done. */
export async function fillContext(store: Store, date: string): Promise<{
  room: number; content: number; share: () => number; areaOf: (s: Story) => Promise<number>; close: () => Promise<void>;
}> {
  const total = profile.issue.pages;
  const samples = sampleAdsOf(store);
  let ads = standInsMovable(store.ads(date)).filter((a) => !samples.isSample(a.id) || samples.use(a.id));
  if (!ads.length && !store.ads(date).length) ads = referenceAds(date).filter((a) => samples.use(a.id));
  const m = await Measurer.open(FONTS, FACES);
  try {
    const chrome: Awaited<ReturnType<typeof chromeFor>>[] = [];
    for (let i = 0; i < total; i++) chrome.push(await chromeFor(i + 1, total, date, issueNumberFor(date, store), m, { printed: titleDateOf(store, date) }));
    ads = chrome.flatMap((c, i) => arrangeAds(ads.filter((a) => a.page === i + 1), { top: c.bodyTop, bottom: c.bodyBottom }));
    const room = chrome.reduce((sum, c, i) => {
      const band = (c.bodyBottom - c.bodyTop) * spanWidth(GRID.columns);
      const adArea = ads.filter((a) => a.page === i + 1).reduce((t, a) =>
        t + a.width * Math.max(0, Math.min(a.y + a.height, c.bodyBottom) - Math.max(a.y, c.bodyTop)), 0);
      return sum + Math.max(0, band - adArea);
    }, 0);
    const edits = store.edits(date);
    const dropped = droppedBy(edits);
    const pool = dedupe(applyTextEdits(store.stories(date), edits).filter((s) => !dropped.has(s.id) && !isAavtikal(s) && inPaperLanguage(s)))
      .sort(byRank);
    const packer = new Packer(m);
    const ctx = {
      room,
      content: (await Promise.all(pool.map((s, i) => packer.naturalArea(s, i === 0)))).reduce((a, b) => a + b, 0),
      share: () => ctx.content / room,
      areaOf: (s: Story) => packer.naturalArea(s, false),
      close: () => m.close(),
    };
    return ctx;
  } catch (e) {
    await m.close();
    throw e;
  }
}

export async function buildIssue(store: Store, date: string, opts: Opts): Promise<{ issue: IssueRender; report: BuildReport; pages: (EnginePage | null)[] }> {
  // (copies and sister papers always: the editor, 2 Nov; the day's paper by Settings' switch)
  const modular = !!opts.copy || !!opts.sections || process.env.CK_PLANNER === "1" || store.setting("newEngine", false);
  const { log } = opts;
  // how long each part takes (report.timing)
  const began = Date.now();
  const timing = { start: Date.now(), preparing: 0, planning: 0, fitting: 0, print: 0, review: 0 };
  let fitsBefore = fitCalls();
  let stories = store.stories(date);
  /** the day's stories left out as the same news as one of the editor's own articles */
  const sameAsOwn = new Set<string>();
  if (!stories.length && store.releases(date).length) {
    const { rewriteDay } = await import("./editorial/rewrite.ts");
    await rewriteDay(store, date, { log });
    stories = store.stories(date);
  }
  if (!stories.length) throw new Error(`no stories for ${date}: ingest and rewrite the day first`);
  stories = await widePhotos(store, date, stories);
  // the sample ads, as the editor keeps them (the Ads screen): all off, or some
  const samples = sampleAdsOf(store);
  let ads = standInsMovable(store.ads(date)).filter((a) => !samples.isSample(a.id) || samples.use(a.id));
  if (!ads.length && !store.ads(date).length) {
    // (all of them kept for the day, so one turned back on returns; the ones in use printed)
    const all = referenceAds(date);
    for (const a of all) store.putAd(a);
    ads = all.filter((a) => samples.use(a.id));
    if (ads.length) log(`no ads booked for ${date}: placed the sample ads`);
  }
  // (an ad or the birthday card the editor took out of the day's paper, the Paper screen's Remove: 10 Dec;
  // a copy keeps the ads its own batch gave it)
  const removed = droppedBy(store.edits(date));
  if (!opts.copy) {
    const out = ads.filter((a) => removed.has(`ad-${a.id}`));
    if (out.length) log(`  ads the editor took out: ${out.map((a) => a.id).join(", ")}`);
    ads = ads.filter((a) => !removed.has(`ad-${a.id}`));
  }
  const sectionList = opts.sections ? profile.sections ?? [] : [];
  const total = opts.pages ?? (opts.sections ? opts.sections.base.length + sectionList.length : profile.issue.pages);
  // (the 8-page paper's own pages: their section's title across the top)
  const titleOf = (n: number) => (opts.sections && n > opts.sections.base.length ? sectionList[n - opts.sections.base.length - 1]?.title : undefined);
  const issueNumber = opts.issueNumber ?? issueNumberFor(date, store);

  const m = await Measurer.open(FONTS, FACES);
  let planCost = 0;
  let planEntries: BuildReport["plan"] = [];
  /** the stories the editor chose for the front page, his lead first (8 Dec): checked on page 1 (gate S17) */
  let frontIds: string[] = [];
  /** a customer's articles on the inside page the editor chose (9 Dec): checked there (gate S17) */
  let pinIds: (readonly [string, number])[] = [];
  // (stories taken out as the same news as one kept: reported with those left out)
  const sameNews: Story[] = [];
  // (and those the plan finds out of date by the time the paper is read)
  const staleNews: Story[] = [];
  let enginePages: (EnginePage | null)[] = [];
  let result!: { pages: Map<number, Element[]>; placed: { page: number; story: Story; variant: string; cols: number; rank: number }[];
                 gaps: { page: number; col: number; y0: number; y1: number }[]; leftOut: Story[];
                 plans: PagePlan[]; spent: number; factChecks: { story: string; detail: string }[] };
  const chrome: Awaited<ReturnType<typeof chromeFor>>[] = [];
  try {
    for (let i = 0; i < total; i++) chrome.push(await chromeFor(i + 1, total, date, issueNumber, m, { printed: titleDateOf(store, date), blank: !!opts.copy || !!opts.sections?.blank, ...(titleOf(i + 1) ? { title: titleOf(i + 1) } : {}) }));
    // the MLAs' birthday card (editorial/birthdays.ts, 7 Dec): on page 3 of the day's paper, laid out as a box the
    // stories go round, as an ad is; a copy's only when its batch asked for it (the 8-page paper keeps page 3's);
    // the day's paper only while the Birthdays screen's switch is on (`birthdayCard`, 10 Dec)
    if (!opts.sections && (opts.copy ? !!opts.copy.birthday?.length : store.setting("birthdayCard", true))) {
      const card = await birthdayCard(store, titleDateOf(store, date), Math.min(3, total), m, log, opts.copy?.birthday)
        .catch((e: unknown) => { log(`  birthday card left out: ${e instanceof Error ? e.message : e}`); return null; });
      if (card && !opts.copy && removed.has(`ad-${card.id}`)) log("  the birthday card: taken out by the editor");
      else if (card) ads = [...ads, card];
    }
    // the ads the layout may place go to the foot of their page (layout/ads.ts)
    {
      const booked = ads;
      ads = chrome.flatMap((c, i) => arrangeAds(ads.filter((a) => a.page === i + 1), { top: c.bodyTop, bottom: c.bodyBottom }));
      // (an ad with no room on its page: said, not dropped quietly)
      for (const a of booked) if (a.page <= total && !ads.some((x) => x.id === a.id)) log(`  ad ${a.id} has no room on page ${a.page}: left out`);
    }
    // content-sized pages (layout/pack.ts): every page packed in turn from the
    // stories not placed yet, most important first
    const edits = store.edits(date);
    const dropped = droppedBy(edits);
    const releases = new Map([...store.releases(date), ...store.releases(newsDay(date)), ...(opts.sections ? store.releases(sectionsDay(date)) : [])].map((r) => [storyIdOf(r), r]));
    // a feature article (editorial/features.ts) is its own source: the gap
    // closer can lengthen it or brief it from its text, and the number check
    // against a text with no numbers keeps it free of them
    for (const s of stories.filter((s) => s.id.startsWith("f-"))) {
      releases.set(s.id, { id: 0, date, url: s.source, office: s.source, headline: s.headline, subhead: s.deck,
                           body: s.bodies.long, photos: [], fetchedAt: "" });
    }
    // every story prints a headline, a sub-heading and its body: a story
    // without a deck gets its release's own sub-heading, else one written for it
    // (the release's own at once; those the AI writes, all together and beside the editorial plan below)
    for (const s of stories) {
      const sub = !s.deck?.trim() ? releases.get(s.id)?.subhead?.trim() : undefined;
      if (sub) { s.deck = sub; store.putStory(s); }
    }
    const decksRun = Promise.all(stories.filter((s) => !s.deck?.trim() && releases.has(s.id)).map(async (s) => {
      const deck = (await writeDeck(store, s, releases.get(s.id)!, { log }))?.deck;
      if (deck) {
        s.deck = deck;
        store.putStory(s);
      }
    }));
    // a speech's full text written up beside the event's own story (stories
    // written before the rewrite grouped them): the event's story is enough
    const outdated = outdatedTelegram(store, date);
    const speechDup = (s: Story) => {
      const r = releases.get(s.id);
      return !!r && !alwaysPrinted(s) && isSpeechText(r) && stories.some((o) => o.id !== s.id && !dropped.has(o.id) && !!releases.get(o.id) && speechTwin(r, releases.get(o.id)!));
    };
    if (outdated.size) log(`  Telegram news sent on an earlier day, outdated: left out: ${[...outdated].join(", ")}`);
    // a news outlet's story its check still finds fault with: left out, there's other news (28 Nov: "31" for the
    // report's 29 printed in 22 of 33 copies); its numbers read again by today's rules, a stale flag not held against it
    const faulty = new Set(stories.filter((s) => {
      if (!s.id.startsWith("n") || !s.factCheck) return false;
      const r = releases.get(s.id);
      if (!s.factCheck.startsWith("numbers") || !r) return true;
      const all = s.mergedFrom?.length ? s.mergedFrom.map((id) => store.release(id)).filter((x): x is NonNullable<typeof x> => !!x) : [r];
      return numbersNotIn(`${s.headline} ${s.deck} ${s.bodies.long}`, all.map((x) => `${x.headline} ${x.subhead} ${x.body}`).join("\n"), r.date).length > 0;
    }).map((s) => s.id));
    if (faulty.size) log(`  news outlets' stories with a number their reports don't have: left out: ${[...faulty].join(", ")}`);
    // (never Aavtikal's explainers: the paper prints news only, 28 Nov -- "remove aavtikaal. i want only news")
    let pool = dedupe(applyTextEdits(stories, edits).filter((s) => !dropped.has(s.id) && !outdated.has(s.id) && !faulty.has(s.id) && !speechDup(s) && !isAavtikal(s) && (opts.copy?.translate || inPaperLanguage(s))))
      .map((s) => ({ ...s, photos: s.photo ? [s.photo, ...(releases.get(s.id)?.photos ?? []).filter((u) => u !== s.photo)] : [] }))
      .sort(byRank);
    // the editorial plan ranks the day's stories (an editor's own rank wins)
    const rankedByEditor = new Set(edits.filter((e) => typeof e.change.priority === "number").map((e) => e.storyId));
    // (his own lead: a story he ranked "the lead" himself)
    const ownLead = (s: Story | undefined) => !!s && rankedByEditor.has(s.id) && s.priority === 1;
    // (a story he chose for the front page is his choice too: kept in, never ranked again by the plan, 8 Dec)
    for (const s of pool) if (s.front) rankedByEditor.add(s.id);
    // (a copy ranks as the day's paper did, its plan given; none when the day's had none: not asked again)
    const planned = opts.copy?.plan ? (opts.copy.plan.length ? { plan: opts.copy.plan, cost: 0 } : null) : await planDay(store, date, pool, { log });
    // the sub-headings the AI wrote meanwhile, on the stories laid out
    await decksRun;
    const deckOf = new Map(stories.map((s) => [s.id, s.deck]));
    pool = pool.map((s) => (s.deck?.trim() || !deckOf.get(s.id) ? s : { ...s, deck: deckOf.get(s.id)! }));
    if (planned) {
      const by = new Map(planned.plan.map((p) => [p.id, p]));
      pool = pool.map((s) => (!rankedByEditor.has(s.id) && by.has(s.id) ? { ...s, priority: by.get(s.id)!.rank } : s))
        .sort(byRank);
      log(`  editorial plan: leads ${planned.plan.filter((p) => p.rank === 1).map((p) => p.id).join(", ") || "none"}`);
    }
    // a story about a followed company placed higher (editorial/companies.ts, 10 Dec: "put them in priority"),
    // after the plan's ranks (10 Dec's first paper: the plan ranked them 4 and 5 again and all four were held for room):
    // a "high" one with the official news; never above what the editor ranked himself, or his own words
    {
      const followed = companies(store);
      let n = 0;
      pool = pool.map((s) => {
        if (rankedByEditor.has(s.id) || wordForWord(s) || alwaysPrinted(s)) return s;
        const c = companyIn(aboutText(s), followed);
        const to = c ? Math.min(s.priority, c.level === "high" ? 2 : 3) : s.priority;
        if (to !== s.priority) n++;
        return to !== s.priority ? { ...s, priority: to } : s;
      }).sort(byRank);
      if (n) log(`  ${n} story(ies) about the followed companies placed higher`);
      // the best of them never held for room (11 Dec: "we need to cover all the companies"), the "high" ones first;
      // the rest go to the 8-page paper's business page when the day's pages have no room (editorial/sections.ts)
      const ofCompany = pool.filter((s, i) => i > 0 && !s.editorsColumn && !rankedByEditor.has(s.id) && !wordForWord(s) && !alwaysPrinted(s))
        .map((s) => ({ s, c: companyIn(aboutText(s), followed) })).filter((x) => !!x.c)
        .sort((a, b) => Number(b.c!.level === "high") - Number(a.c!.level === "high") || a.s.priority - b.s.priority)
        .slice(0, companyLimits(store).kept).map((x) => x.s.id);
      if (ofCompany.length) {
        pool = pool.map((s) => (ofCompany.includes(s.id) ? { ...s, keep: true } : s));
        log(`  the followed companies' news kept in: ${ofCompany.join(", ")}`);
      }
      // local government's best few never held for room either (editorial/news.ts LOCAL, 13 Dec)
      const { LOCAL } = await import("./editorial/news.ts");
      const ofLocal = pool.filter((s, i) => i > 0 && s.local && !s.keep && !s.editorsColumn && !rankedByEditor.has(s.id) && !wordForWord(s) && !alwaysPrinted(s))
        .sort((a, b) => a.priority - b.priority).slice(0, LOCAL.kept).map((s) => s.id);
      if (ofLocal.length) {
        pool = pool.map((s) => (ofLocal.includes(s.id) ? { ...s, keep: true } : s));
        log(`  local government's news kept in: ${ofLocal.join(", ")}`);
      }
    }
    // nothing that reads old the morning the paper is read (5 Nov: All India Radio's "the
    // cabinet meets today" and a US election's early leads, its result in another story
    // left out): the plan says which; an editor's own rank and his Telegram news stand
    {
      const stale = new Set((planned?.plan ?? []).filter((p) => p.outdated).map((p) => p.id));
      const old = pool.filter((s) => stale.has(s.id) && !rankedByEditor.has(s.id) && !alwaysPrinted(s));
      if (old.length) log(`  out of date by the time the paper is read, left out: ${old.map((s) => s.id).join(", ")}`);
      pool = pool.filter((s) => !old.includes(s));
      staleNews.push(...old);
    }
    // the same news once in the paper (30 Oct: the PM's Banaskantha visit printed
    // three times, the news, the works and the speech): the plan says which stories
    // are one event, and two reports sharing most of their words are one anyway
    {
      const eventOf = new Map((planned?.plan ?? []).filter((p) => p.event?.trim()).map((p) => [p.id, p.event!.trim().toLowerCase()]));
      const report = (s: Story) => ({ headline: s.headline, body: s.bodies.long });
      const same = (a: Story, b: Story) => (!!eventOf.get(a.id) && eventOf.get(a.id) === eventOf.get(b.id)) || newsOverlap(report(a), report(b)) >= SAME_STORY;
      const { kept, twins, twinsOf } = oneReportOfEach(pool, same, (s) => rankedByEditor.has(s.id) || alwaysPrinted(s));
      // (the reports left out are the kept one's facts too, for a longer version of it)
      for (const [id, others] of twinsOf) {
        const r = releases.get(id);
        if (r) releases.set(id, { ...r, body: [r.body, ...others.map((t) => releases.get(t.id)?.body ?? t.bodies.long)].join("\n\n") });
      }
      if (twins.length) log(`  the same news as a story kept, left out: ${twins.map((s) => s.id).join(", ")}`);
      pool = kept.map((s) => ({ ...s, photos: s.photos ?? [] })).sort(byRank);
      sameNews.push(...twins);
    }
    planCost = planned?.cost ?? 0;
    planEntries = planned?.plan ?? [];
    // a few of the day's biggest national and world stories always in the
    // paper (24 Oct: the editor asked for them), the best ranked of each kind
    // raised to where the pages take them -- All India Radio says which is which;
    // PIB's releases from Delhi, translated, are national news
    const kind = (s: Story) => (s.translatedFrom && s.id.startsWith("p") ? "રાષ્ટ્રીય" : releases.get(s.id)?.ministry);
    for (const [section, want] of [["રાષ્ટ્રીય", 3], ["આંતરરાષ્ટ્રીય", 2]] as const) {
      const best = pool.filter((s) => kind(s) === section && !rankedByEditor.has(s.id)).sort((a, b) => a.priority - b.priority).slice(0, want);
      if (!best.length) continue;
      pool = pool.map((s) => (best.includes(s) && s.priority > 3 ? { ...s, priority: 3 } : s))
        .sort(byRank);
      log(`  ${section === "રાષ્ટ્રીય" ? "national" : "world"} news kept in: ${best.map((s) => s.id).join(", ")}`);
    }
    // what the editor sent the paper's Telegram bot: never ranked below 2 by the plan
    // (26 Oct: always in the paper; the layout never holds one back while another can be)
    pool = pool.map((s) => (alwaysPrinted(s) && !rankedByEditor.has(s.id) && s.priority > 2 ? { ...s, priority: 2 } : s))
      .sort(byRank);
    // no page led by a few lines (the editor's own rank stands): a story too short for a lead's headline isn't
    // ranked a lead, nor a short item above the day's ordinary stories (its
    // headline can't be bigger than theirs: 28 Oct)
    const words = (s: Story) => wordCount(s.bodies.long);
    pool = pool.map((s) => (rankedByEditor.has(s.id) ? s
      : words(s) < SHORT_WORDS ? { ...s, priority: Math.max(s.priority, 4) }
      : s.priority === 1 && words(s) < LEAD_WORDS ? { ...s, priority: 2 } : s))
      .sort(byRank);
    // the editor's own lead leads (8 Dec, the developer: the plan ranks a few stories a lead
    // too, and one of them with a photo or a longer text came first)
    {
      const his = pool.find(ownLead);
      if (his && pool[0] !== his) {
        pool = [his, ...pool.filter((s) => s !== his)];
        log(`  the lead: ${his.id} (the editor's own)`);
      }
    }
    // the front page's lead: a story long enough to carry a lead's headline, an
    // important one with a photo first (28 Oct: the plan made a 134-word radio
    // item the lead; too short for a lead's headline, page 1 had none) -- the editor's own lead stands
    if (pool[0] && !rankedByEditor.has(pool[0].id) && wordCount(pool[0].bodies.long) < LEAD_WORDS) {
      const k = pool.findIndex((s) => s.priority <= Math.max(2, pool[0].priority) && wordCount(s.bodies.long) >= LEAD_WORDS);
      if (k > 0) {
        const [s] = pool.splice(k, 1);
        log(`  the lead: ${s.id} (${pool[0].id} is too short for one)`);
        pool.unshift({ ...s, priority: Math.min(s.priority, pool[0].priority) });
      }
    }
    // the front page's lead has a photo (the editor, 30 Oct), an important story
    // first, else any long enough for a lead -- the editor's own lead stands. A photo too
    // small to print sharp at any width is none (10 Nov: a 300-pixel one made the lead, and
    // five layouts in a row left it out)
    const sharp = await sharpPhotos(pool);
    if (pool[0] && !rankedByEditor.has(pool[0].id) && !sharp.has(pool[0].id)) {
      const lead = (s: Story) => sharp.has(s.id) && wordCount(s.bodies.long) >= LEAD_WORDS;
      const near = pool.findIndex((s) => lead(s) && s.priority <= Math.max(2, pool[0].priority));
      const k = near > 0 ? near : pool.findIndex(lead);
      if (k > 0) {
        const [s] = pool.splice(k, 1);
        log(`  the lead: ${s.id} (${pool[0].id} has no photo)`);
        pool.unshift({ ...s, priority: Math.min(s.priority, pool[0].priority) });
      }
    }
    // the editor's column, once in the paper: a story of the day, no photo, on an
    // inside page's edge in two columns (the editor, 30 Oct; layout/designs.ts): Gujarat's
    // own news first, one with no photo of its own, the longest (the lead and what the editor sent stay as they are)
    // (in order: layout takes the first whose headline can be set in two columns)
    let columnPicks: string[] = [];
    const columnTitle = profile.editorial.columnTitle;
    // (copies too, the day's own pick: from 2 Nov they had none, the column being no must; 13 Nov, the
    // developer: "the copy removed tantri sthanethi")
    // (the Paper screen: no editor's column tonight, or a story taken out of it -- 10 Dec)
    const notColumn = new Set([...edits.filter((e) => typeof e.change.notColumn === "boolean")
      .reduce((m, e) => m.set(e.storyId, e.change.notColumn as boolean), new Map<string, boolean>())].filter(([, v]) => v).map(([k]) => k));
    if (columnTitle && dropped.has(NO_COLUMN)) log("  no editor's column tonight: the editor's choice");
    if (columnTitle && !dropped.has(NO_COLUMN)) {
      // (never an Aavtikal explainer: the column is the paper's own word on the day's news, Gujarat's first)
      // (never negative news, the government's own first: 10 Dec, the developer; editorial/grim.ts)
      const fit = pool.filter((s) => !alwaysPrinted(s) && !rankedByEditor.has(s.id) && !isAavtikal(s) && wordCount(s.bodies.long) >= COLUMN_WORDS && !negative(s) && !notColumn.has(s.id));
      const prefers = profile.editorial.columnPrefers ? new RegExp(profile.editorial.columnPrefers) : null;
      const local = (s: Story) => 2 * Number(government(s)) + Number(!!prefers?.test(`${s.headline} ${s.bodies.long.slice(0, 300)}`));
      columnPicks = fit.sort((a, b) => local(b) - local(a) || Number(!!a.translatedFrom) - Number(!!b.translatedFrom) || Number(!!a.photo) - Number(!!b.photo)
                                     || b.bodies.long.length - a.bodies.long.length || a.id.localeCompare(b.id)).map((s) => s.id);
      // a copy given its own stories for it (editorial/copies.ts, 28 Nov): those alone, none another copy has,
      // and no turn of the day's picks after them (with 6 copies and 2 or 3 picks, they came round again)
      const own = opts.copy?.columnStories;
      if (own) columnPicks = own.filter((id) => fit.some((x) => x.id === id));
    }
    // feature articles print like the news: no kicker, no special title (24 Oct, the editor's wish)
    pool = pool.map((s) => (s.id.startsWith("f-") ? { ...s, kicker: "" } : s));
    // the editor's own articles, word for word (editorial/articles.ts): always printed
    if (!opts.copy) {
      // (one he took out on the Paper screen stays out: 10 Dec)
      const own = paperArticleStories(date).filter((s) => !dropped.has(s.id));
      if (own.length) log(`  the editor's own article(s), word for word: ${own.map((s) => s.id).join(", ")}`);
      // (a story that is the same news as one of his own articles: his prints, not it -- 18 Nov, he typed
      // his seven Telegram news in as his own articles and each printed twice)
      const sources = new Map(store.releases(date).map((r) => [storyIdOf(r), r]));
      const asText = (s: Story) => ({ headline: s.headline, body: s.bodies.long });
      for (const s of pool) {
        const r = sources.get(s.id);
        if (own.some((o) => newsOverlap(asText(s), asText(o)) >= SAME_STORY || (!!r && newsOverlap(r, asText(o)) >= SAME_STORY))) sameAsOwn.add(s.id);
      }
      if (sameAsOwn.size) log(`  the same news as the editor's own article, left out: ${[...sameAsOwn].join(", ")}`);
      pool = [...pool.filter((s) => !sameAsOwn.has(s.id)), ...own.map((s) => ({ ...s, photos: s.photos ?? [] }))];
    }
    let checkedAhead = 0;
    // what the likely stories say checked before the layout, not after: a wrong one written
    // again now costs a story, found on the page it cost the whole paper another try
    if (modular && !opts.copy) {
      const ahead = await checkPlaced(store, pool.slice(0, FACTS_AHEAD), log);
      checkedAhead = ahead.cost;
      const wrong = new Set(store.stories(date).filter((s) => s.factCheck && pool.slice(0, FACTS_AHEAD).some((x) => x.id === s.id)).map((s) => s.id));
      if (wrong.size) {
        await repairFacts(store, date, log, wrong);
        pool = pool.map((s) => { const now = wrong.has(s.id) ? store.story(s.id) : null; return now ? { ...s, headline: now.headline, deck: now.deck, bodies: now.bodies, caption: now.caption, factCheck: now.factCheck } : s; });
        // (one still wrong waits behind the rest, unless it's the lead or the editor's own)
        const stuck = (s: Story, i: number) => i > 0 && !!s.factCheck && wrong.has(s.id) && !alwaysPrinted(s);
        pool = [...pool.filter((s, i) => !stuck(s, i)), ...pool.filter((s, i) => stuck(s, i))];
      }
    }
    const packer = new Packer(m);
    // spread the day's copy over all the pages: each page's share of it is
    // its share of the room the pages have (their band, less their ads)
    const room = Array.from({ length: total }, (_, i) => {
      const band = (chrome[i].bodyBottom - chrome[i].bodyTop) * spanWidth(GRID.columns);
      const adArea = ads.filter((a) => a.page === i + 1).reduce((s, a) =>
        s + a.width * Math.max(0, Math.min(a.y + a.height, chrome[i].bodyBottom) - Math.max(a.y, chrome[i].bodyTop)), 0);
      return Math.max(0, band - adArea);
    });
    let rewordCost = 0;
    let originals: Map<string, Story> | undefined;
    let longerBy: Map<string, number> | undefined;
    let leadLonger = false;
    if (opts.copy) {
      const c = opts.copy;
      // (the day's report of a customer's news gives way to his own article: never printed twice, 2 Nov)
      originals = new Map(pool.map((s) => [s.id, s]));
      const given = c.drop?.length ? pool.filter((s) => !c.drop!.includes(s.id)) : pool;
      // the order the pages are filled in, shuffled: importance still counts,
      // with enough chance that every copy comes out its own
      const spread = c.shuffle === "anywhere" ? 4 : 2.5;
      const shuffled = (list: Story[]) => {
        const lead = c.lead && list.some((s) => s.id === c.lead) ? c.lead : list[0]?.id;
        // (the editor's own lead first, then his front-page stories: a translated paper translates them first)
        const keyed = list.map((s) => ({ s, k: ownLead(s) || (c.shuffle === "keepLead" && s.id === lead) ? -Infinity : s.front ? s.priority - 1e6 : s.priority + c.rng() * spread + (s.onPage ? 1e6 : 0) }));
        return keyed.sort((a, b) => a.k - b.k).map((x) => x.s);
      };
      // (the copy's fixed articles, as given: never reworded)
      const extras = new Set(c.extras ?? []);
      if (c.translate) {
        // a translated paper: its order first, then translated down it only as far as
        // its pages need (copy to fill them fillTarget times over at its natural size,
        // as the Hindi top-up counts it) -- the editor's news always. 5 Nov: all 58 of
        // the day's stories were translated for an Urdu paper printing 22
        const order = shuffled([...given, ...extras]);
        const place = new Map(order.map((s, i) => [s.id, i]));
        const rooms = room.reduce((a, b) => a + b, 0);
        const words: Story[] = order.filter((s) => extras.has(s));
        let have = 0, next = 0;
        for (let round = 0; next < order.length && have < profile.editorial.fillTarget * rooms; round++) {
          const batch = round ? order.slice(next, next + TRANSLATE_BATCH) : order.filter((s, i) => i < TRANSLATE_BATCH || alwaysPrinted(s));
          next = round ? next + TRANSLATE_BATCH : TRANSLATE_BATCH;
          const got = await c.reword(batch.filter((s) => !extras.has(s) && (round === 0 || !alwaysPrinted(s))));
          rewordCost += got.cost;
          // (one that couldn't be put into the paper's language stays out)
          for (const s of got.pool.filter((x) => inPaperLanguage(x))) {
            words.push(s);
            have += await packer.naturalArea(s, place.get(s.id) === 0);
          }
        }
        pool = words.sort((a, b) => place.get(a.id)! - place.get(b.id)!) as typeof pool;
        // (how much longer each runs in the paper's language: its facts written to a slot go as far)
        const was = (s: Story) => wordCount(originals!.get(s.id)?.bodies.long ?? "");
        longerBy = new Map(words.filter((s) => was(s) > 0).map((s) => [s.id, Math.min(2, Math.max(0.5, wordCount(s.bodies.long) / was(s)))]));
        const left = Math.max(0, order.length - next);
        log(`  translated ${words.length - extras.size} of ${order.length - extras.size} stories, ${Math.round((have / rooms) * 100)}% of the pages` +
            (left ? `: the other ${left} not needed` : ""));
      } else {
        const got = await c.reword(given);
        rewordCost = got.cost;
        pool = shuffled([...got.pool, ...extras]) as typeof pool;
      }
      // the copy's front page led, as the day's is, by a story long enough for a lead and with a photo,
      // the first in its shuffled order that is (7 Nov: a 192-word article drawn first could lead only
      // 4 columns wide, and the copy's first try left its front page unlaid). A customer's article counts
      // at the longest it may print (shorten.ts)
      const longest = (x: Story) => wordCount(x.cuts && !x.cuts.whole ? x.cuts.bodies[0] ?? x.bodies.long : x.bodies.long);
      const sharp = await sharpPhotos(pool);
      // (or one with a sharp photo whose release has the facts for a lead's length: written longer for
      // it, as the day's paper's lead is -- 17 Nov, the developer: more stories that can lead; and a
      // customer's article from ARTICLE_LEAD_WORDS)
      const facts = (x: Story) => { const r = releases.get(x.id); return r ? wordCount(paragraphs(r.body).join(" ")) : 0; };
      const grows = (x: Story) => !c.translate && !wordForWord(x) && longest(x) < LEAD_WORDS && longest(x) >= MIN_WORDS_FOR_LEAD
        && facts(x) >= Math.max(LEAD_WORDS, longest(x) * MORE_IN_RELEASE);
      // (never one the editor put on an inside page, 9 Dec)
      const leads = (x: Story) => !x.onPage && sharp.has(x.id) && (longest(x) >= (wordForWord(x) ? ARTICLE_LEAD_WORDS : LEAD_WORDS) || grows(x));
      // (any story anywhere: each copy led by its turn of the stories that can lead, most important first --
      // 14 Nov, the developer: "the lead story should also change"; all 8 copies had the day's)
      const can = c.shuffle === "anywhere" && c.number ? pool.filter(leads).sort(byRank) : [];
      // (the editor's own lead leads every copy: 8 Dec, the developer)
      const his = pool.find(ownLead);
      if (his) {
        pool = [his, ...pool.filter((s) => s !== his)];
        log(`  the lead: ${his.id} (the editor's own)`);
      } else if (can.length > 1) {
        // (a try after one whose front page failed -- its lead's photo left out, or white space -- takes the
        // next in turn: 5 Dec's copy 31 came out four times with the same front page, its lead's photo out
        // and a strip 6 cm deep empty under it, though the same lead with the same photo printed in copy 13)
        const x = can[(c.number! - 1 + (c.leadShift ?? 0)) % can.length];
        pool = [x, ...pool.filter((s) => s !== x)];
        log(`  the lead: ${x.id} (copy ${c.number}'s turn of ${can.length} that can lead${c.leadShift ? `, ${c.leadShift} on after its front page failed` : ""}${grows(x) ? `; written longer from its release` : ""})`);
        leadLonger = grows(x);
      } else if (pool[0] && !(c.shuffle === "keepLead" && pool[0].id === c.lead) && !leads(pool[0])) {
        const k = pool.findIndex(leads);
        if (k > 0) {
          const [x] = pool.splice(k, 1);
          log(`  the lead: ${x.id} (${pool[0].id} is too short for one, or has no photo)`);
          pool.unshift(x);
          leadLonger = grows(x);
        }
      }
    }
    // the stories the editor chose for the front page, and a customer's articles ticked for it: on page 1
    // of the paper and every copy (8 Dec, the developer: "give me the power to select what news goes into
    // first page on paper and copies also"), his own first, as many as the page holds beside its lead
    {
      const chosen = pool.slice(1).filter((s) => s.front && !opts.sections).sort((a, b) => Number(wordForWord(a)) - Number(wordForWord(b)));
      const front = chosen.slice(0, FRONT_MOST - 1).map((s) => s.id);
      if (chosen.length > front.length) log(`  chosen for the front page, no room there beside the ${FRONT_MOST - 1} others: ${chosen.slice(front.length).map((s) => s.id).join(", ")}`);
      if (front.length) log(`  chosen for the front page: ${front.join(", ")}`);
      frontIds = opts.sections ? [] : [...(ownLead(pool[0]) || pool[0]?.front ? [pool[0].id] : []), ...front];
    }
    const front = frontIds.filter((id) => id !== pool[0]?.id);
    // a customer's article on the page the editor chose for it (2, 3, 4...), in every copy (9 Dec, the developer:
    // "give us the power to choose that on which page does our inserted news goes"); page 1 is `front`
    const pinPage = new Map(opts.sections ? [] : pool.slice(1).flatMap((s) => (s.onPage && s.onPage > 1 && !front.includes(s.id) ? [[s.id, Math.min(total, s.onPage)] as const] : [])));
    pinIds = [...pinPage];
    if (pinPage.size) log(`  on the pages the editor chose: ${[...pinPage].map(([id, p]) => `${id} p${p}`).join(", ")}`);
    // the editor's column never the front page's lead; a copy's its turn of the day's best few, on its
    // turn of pages 2, 3 and 4 (14 Nov: 7 of 8 copies had the same story in it, all on page 4)
    columnPicks = columnPicks.filter((id) => id !== pool[0]?.id && !front.includes(id) && !pinPage.has(id) && !opts.copy?.notColumn?.includes(id));
    let columnPage: number | undefined;
    if (opts.copy?.number && opts.copy.shuffle !== "samePage" && columnPicks.length && !opts.copy.columnStories) {
      const k = opts.copy.number - 1;
      const few = Math.min(COLUMN_TURNS, columnPicks.length);
      columnPicks = [...columnPicks.slice(k % few, few), ...columnPicks.slice(0, k % few), ...columnPicks.slice(few)];
      if (total >= 4) columnPage = 2 + (Math.floor(k / few) + k) % 3;
    } else if (opts.copy?.number && opts.copy.columnStories && total >= 4) columnPage = 2 + (opts.copy.number - 1) % 3;
    // a copy's articles (and the editor's news) each on its turn of the pages: article k in copy n on page
    // (k + n - 1) mod the pages, where that page can take it (the developer, 15 Nov: "those article's position
    // still repeated in few copies" -- the shuffle leant on importance, and the same ones came first)
    let mustPage: Map<string, number> | undefined;
    if (opts.copy?.number && opts.copy.shuffle !== "samePage" && total > 1) {
      const n = opts.copy.number;
      const musts = pool.slice(1).filter((s) => (alwaysPrinted(s) || wordForWord(s)) && !front.includes(s.id) && !pinPage.has(s.id)).sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
      mustPage = new Map(musts.map((s, k) => [s.id, 1 + (k + n - 1) % total]));
      if (musts.length) log(`  the articles' pages, copy ${n}'s turn: ${musts.map((s) => `${s.id} p${mustPage!.get(s.id)}`).join(", ")}`);
    }
    // a copy's own article for it, from the paper's website: no other copy's, and no story of this copy's
    // (the developer, 15 Nov: over 8 copies 3 of the day's stories took turns in it, each printed as an
    // ordinary story in the other copies)
    const columnOnly = columnTitle ? (opts.copy?.column ?? []).filter((x) => !pool.some((s) => s.id === x.id)) : [];
    if (columnOnly.length) {
      pool = [...pool, ...columnOnly.map((x) => ({ ...x, photo: null, photos: [] }))];
      columnPicks = [...columnOnly.map((x) => x.id), ...columnPicks];
      if (opts.copy?.number && total >= 4) columnPage = 2 + (opts.copy.number - 1) % 3;
    }
    // the 8-page paper: the day's last page laid out again as an inside page, with its own stories, and each
    // section page with its section's; the day's other pages kept as they are
    let fixedPage: Map<string, number> | undefined;
    let keep = opts.keep;
    let noItems: Set<number> | undefined;
    if (opts.sections) {
      const sx = opts.sections, n = sx.base.length;
      // (its stories as the day's paper printed them, the lengths they were set at)
      // (one written again since for what the fact check found: its new words, pipeline.ts "sections")
      const last = (sx.base[n - 1]?.placed ?? []).map((p) => p.module.story).map((x) => {
        const now = x.factCheck ? store.story(x.id) : null;
        return now && !now.factCheck ? { ...x, headline: now.headline, deck: now.deck, bodies: now.bodies, factCheck: undefined } : x;
      });
      const pageOf = new Map(sectionList.map((x, k) => [x.id, n + 1 + k]));
      // (a story the editor took out of the 8-page paper stays out: 10 Dec)
      const own = sx.stories.filter((x) => pageOf.has(x.section ?? "") && !dropped.has(x.id)).map((x) => ({ ...x, photos: x.photos ?? (x.photo ? [x.photo] : []) }));
      pool = [...last.map((x) => ({ ...x, photos: x.photos ?? [] })), ...own] as typeof pool;
      fixedPage = new Map([...last.map((x) => [x.id, n] as const), ...own.map((x) => [x.id, pageOf.get(x.section!)!] as const)]);
      keep = new Map(sx.base.slice(0, n - 1).flatMap((p, i) => (p ? [[i + 1, p] as const] : [])));
      noItems = new Set(sectionList.map((_, k) => n + 1 + k));
      columnPicks = last.filter((x) => x.editorsColumn).map((x) => x.id);
      log(`the ${total}-page paper: pages 1-${n - 1} as the day's, page ${n} laid out again as an inside page; ` +
          sectionList.map((x, k) => `page ${n + 1 + k} ${x.id}: ${own.filter((o) => o.section === x.id).length} stories`).join(", "));
    }
    // a story with letters the paper's fonts have nothing for (Armenian and Malayalam names in 11 Nov's)
    // is left out, not printed with them cut from its words; one that must print keeps its place
    const unprintable = pool.filter((x, i) => i > 0 && !alwaysPrinted(x) && !rankedByEditor.has(x.id) && lettersLost(`${x.headline} ${x.deck} ${x.bodies.long}`) >= LOST_MOST);
    if (unprintable.length) {
      log(`  letters the paper's fonts can't print, left out: ${unprintable.map((x) => x.id).join(", ")}`);
      pool = pool.filter((x) => !unprintable.includes(x));
    }
    // only the likeliest stories measured and weighed: 11 Nov's 123 (the paper's website a source)
    // took 26 minutes to share out over 4 pages that print about 30. The most important ones, and
    // every one that must print, leave plenty to choose from; the rest are left out for room
    const spares: Story[] = [];
    if (!opts.sections && pool.length > total * POOL_PER_PAGE) {
      const mustPrint = (x: Story, i: number) => i === 0 || alwaysPrinted(x) || !!x.keep || rankedByEditor.has(x.id) || front.includes(x.id) || pinPage.has(x.id) || columnPicks.includes(x.id);
      let room = total * POOL_PER_PAGE - pool.filter(mustPrint).length;
      pool = pool.filter((x, i) => mustPrint(x, i) || room-- > 0 || !spares.push(x));
      log(`  the ${pool.length} likeliest stories weighed for the pages; ${spares.length} more left out for room`);
    }
    // a followed company's story without a photo of its own: the company's logo, small (12 Dec: "integrate a company logo
    // for company news when no image is attached"; ingest/logos.ts). Never the lead (its photo is a real one, chosen
    // above), the editor's column, his Telegram news or a customer's article; a company's logo once in the paper
    if (store.setting("companyLogos", true)) {
      const { keptLogo } = await import("./ingest/logos.ts");
      const { creditOf } = await import("./ingest/commons.ts");
      const followed = companies(store);
      const shown = new Set<string>();
      let n = 0;
      for (let i = 1; i < pool.length; i++) {
        const s = pool[i];
        if (s.photo || s.editorsColumn || alwaysPrinted(s) || wordForWord(s)) continue;
        const c = companyIn(aboutText(s), followed);
        const logo = c && !shown.has(c.id) ? keptLogo(store, c) : null;
        if (!c || !logo) continue;
        shown.add(c.id);
        // (the credit its licence asks for, under it; a free one, none)
        const credit = !logo.own && (logo.author || !/^(public domain|pd\b|cc0|godl)/i.test(logo.licence)) ? `${LOGO_CREDIT}${await creditOf(store, { url: logo.url, author: logo.author, licence: logo.licence })}` : "";
        pool[i] = { ...s, photo: logo.url, photos: [logo.url], caption: credit, logo: true };
        n++;
      }
      if (n) log(`  ${n} company story(ies) with the company's logo`);
    }
    log(`planning ${date} (issue ${issueNumber}): ${pool.length} stories, ${ads.length} ads, ${total} pages`);
    let spent = 0;
    const factChecks: { story: string; detail: string }[] = [];
    const finalPlans: PagePlan[] = [];
    const content = (await Promise.all(pool.map((s, i) => packer.naturalArea(s, i === 0)))).reduce((a, b) => a + b, 0);
    const share = Math.min(1.05, content / room.reduce((a, b) => a + b, 0));
    log(`  the day's copy fills ${(share * 100).toFixed(0)}% of the pages at its natural size`);
    const pagesOut = new Map<number, Element[]>();
    timing.start = Date.now();
    // (the stories made ready: sub-headings written, the editorial plan)
    timing.preparing = timing.start - began;
    fitsBefore = fitCalls();
    const placed: { page: number; story: Story; variant: string; cols: number; rank: number }[] = [];
    const gaps: { page: number; col: number; y0: number; y1: number }[] = [];
    const bands = chrome.map((c) => ({ top: c.bodyTop, bottom: c.bodyBottom }));
    // the layout engine (layout/engine.ts): every page designed and solved exactly
    // (the old packer, and its AI gap closing, no longer lay out a page: 26 Oct)
    // (a copy carries no house ad: it's the paper's own name and number, and a copy is another paper's)
    const fillers: FillerCount = { messages: new Set(), houseAds: opts.copy ? Infinity : 0 };
    // (a translated paper's stories too are written to their slots, in its language from their
    // releases' facts and read against them: whole translations left its columns uneven, 5 Nov)
    const v2: EngineResult = await layOut({
      pool, bands, ads, m, store: opts.copy?.store ?? store, releases, ...(originals && !opts.copy?.translate ? { originals } : {}), longer: !opts.copy, ...(leadLonger ? { leadLonger } : {}), toFit: modular && !!opts.copy, ...(longerBy ? { longerBy } : {}), columnPicks, ...(columnPage ? { columnPage } : {}), ...(columnOnly.length ? { columnOnly: columnOnly.map((x) => x.id) } : {}), ...(mustPage ? { mustPage } : {}), ...(front.length ? { front } : {}), ...(pinPage.size ? { pinPage } : {}),
      // (a page repaired alone is planned exactly: it has already failed by trial)
      modular, ...(keep ? { keep } : {}), ...(noItems ? { noItems } : {}),
      // (a little colour on each page, layout/looks.ts: the paper's style since 8 Dec, the developer;
      // Settings' switch turns it off for plain pages; CK_COLOUR_BOXES=0 plain, =frames every story framed)
      ...(process.env.CK_COLOUR_BOXES === "frames" ? { looks: "frames" as const }
        : process.env.CK_COLOUR_BOXES === "1" || (process.env.CK_COLOUR_BOXES !== "0" && store.setting("colourBoxes", true)) ? { looks: true } : {}),
      seed: opts.copy ? 1 + Math.floor(opts.copy.rng() * 2 ** 30) : (seedOf(date) + (opts.seedShift ?? 0) * 7919) % 2 ** 30,
      ...(opts.copy?.shuffle === "samePage" ? { fixedPage: opts.copy.pageOf } : fixedPage ? { fixedPage } : {}),
      date, fillers, log, ...(opts.mend && !opts.copy ? { mend: opts.mend } : {}),
      // (the stories' lengths, then each page as it's laid out -- in the newsroom's words)
      progress: (done, of, what) => opts.progress?.(what === "pages"
        ? { done: total + done, total: total * 2 + 1, label: "planning", item: String(Math.min(total, done + 1)) }
        : { done, total: of, label: "lengths" }),
    });
    spent += v2.cost + checkedAhead;
    factChecks.push(...v2.factChecks);
    pool = v2.leftOut as typeof pool;
    enginePages = v2.pages;
    timing.planning = Date.now() - timing.start;
    const t1 = Date.now();
    for (let n = 1; n <= total; n++) {
      const pageAds = ads.filter((a) => a.page === n);
      // (a page no try could lay out: its ads alone, the rest reported as white space -- not seen in practice)
      const done = v2.pages[n - 1] ?? { page: n, placed: [], ads: pageAds, elements: [], design: "",
        blocks: pageAds.map((a) => ({ id: a.id, kind: "rect" as const, x: a.x, y: a.y, width: a.width, height: a.height })) };
      if (!v2.pages[n - 1]) log(`  page ${n}: not laid out`);
      const body: Element[] = [
        // (a box the paper makes itself, the birthday card: its own drawing in place of a picture)
        ...done.ads.flatMap((ad): Element[] => (ad.elements ? place(ad.elements, ad.x, ad.y)
          : [{ id: `ad-${ad.id}`, kind: "image" as const, articleId: `ad-${ad.id}`, x: ad.x, y: ad.y,
               width: ad.width, height: ad.height, url: ad.url, fit: "fill" as const }])),
        ...done.elements,
      ];
      pagesOut.set(n, profile.language.direction === "rtl" ? mirrored(body, PAGE.width) : body);
      for (const p of done.placed) placed.push({ page: n, story: p.module.story, variant: p.module.variant, cols: p.module.cols, rank: p.module.rank });
      gaps.push(...findGaps(done.blocks, bands[n - 1]).map((g) => ({ page: n, ...g })));
      finalPlans.push({ page: n, placed: done.placed, elements: done.elements, waste: 0, gaps: [] });
      log(`  page ${n}: ${done.placed.map((p) => `${p.module.story.id}(${p.module.cols}col, ${p.module.story.bodies.long.split(/\s+/).length}w` +
          `${p.module.photoMode === 1 ? ", wide photo" : p.module.photoMode === 2 ? `, ${p.module.elements.filter((e) => e.kind === "image").length} photos` : ""}${p.module.photoDropped ? ", no photo" : ""})`).join(" ")}`);
    }
    timing.fitting = Date.now() - t1;
    result = { pages: pagesOut, placed, gaps, leftOut: [...pool, ...spares, ...unprintable, ...sameNews, ...staleNews], plans: finalPlans, spent: spent + rewordCost, factChecks };
  } finally {
    await m.close();
  }
  // (a font with no bold of its own printed bolder where the profile says: its `embolden`;
  // lines set so tight their letters may touch: the body font's, as far as `linesMayTouch`)
  const touch = profile.type.body.linesMayTouch;
  const bolder = (e: Element): Element => {
    if (e.kind !== "text") return e;
    const by = !e.thicken ? profile.fonts[e.font]?.embolden : 0;
    const t = by ? { ...e, thicken: by * e.size } : e;
    return touch && e.font === profile.type.body.font ? { ...t, mayTouch: touch * e.size } : t;
  };
  const pages = chrome.map((c, i) => ({
    number: i + 1, width: PAGE.width, height: PAGE.height,
    elements: [...c.elements, ...(result.pages.get(i + 1) ?? [])].map((e) => bolder(e as Element)) as Element[],
  }));
  const issue = IssueRenderSchema.parse({ issueDate: date, issueNumber, dpi: DPI, fonts: FONTS, pages });

  // page images too, for the website: licensed fonts never leave this server
  const restricted = FONTS.some((f) => f.restricted);
  opts.progress?.({ done: total * 2, total: total * 2 + 1, label: "checking" });
  const t2 = Date.now();
  const browser = await acquireBrowser();
  let printed: Awaited<ReturnType<typeof printIssue>>;
  try {
    printed = await printIssue(issue, { origin: PLOT_ORIGIN, resolve: assetFile, browser,
                                        ...(((restricted || opts.images) && !opts.copy && !opts.sections) || opts.copy?.images ? { images: 150 } : {}) });
  } finally { releaseBrowser(); }
  const { pdf, warnings, images } = printed;
  timing.print = Date.now() - t2;
  const pdfPath = opts.copy?.pdfPath ?? opts.sections?.pdfPath ?? path.join(OUT_DIR, `${profile.id}-${date}.pdf`);
  await mkdir(path.dirname(pdfPath), { recursive: true });
  await writeFile(pdfPath, pdf);
  if (images) {
    const dir = opts.copy?.images ?? pageImageDir(date);
    await mkdir(dir, { recursive: true });
    await Promise.all(images.map((png, i) => writeFile(path.join(dir, `${i + 1}.png`), png)));
  }
  // gate 5: a vision model reviews the finished pages (report only)
  const t3 = Date.now();
  let review: Awaited<ReturnType<typeof reviewPages>> = null;
  if (images && !opts.noReview && !opts.reviewLater) {
    review = await reviewPages(images.map((_, i) => path.join(pageImageDir(date), `${i + 1}.png`)), { log });
  }
  timing.review = Date.now() - t3;
  if (m.unencodable.size) log(`  text the paper's fonts can't set (left as typed): ${[...m.unencodable].join(" ")}`);
  if (removed.size) log(`  characters the paper's fonts have nothing for, taken out: ${[...removed].join(" ")}`);

  const pt = 72 / DPI;
  const whiteSpace = result.gaps.map((g) => ({ page: g.page, col: g.col + 1, height: Math.round((g.y1 - g.y0) * pt * 10) / 10,
                                               y: Math.round(g.y0 * pt * 10) / 10 }));
  const checks = whiteSpace.map((g) => ({ page: g.page, kind: "white-space", detail: `column ${g.col}: ${g.height}pt left empty` }));
  // ---- the release gates: the issue is ready only when every one passes
  const tombstones: string[] = [];
  const hierarchy: string[] = [];
  const headShare: string[] = [];
  for (const plan of result.plans) {
    for (const a of plan.placed) {
      const ma = a.module;
      // (an article printed word for word has a heavy headline only where no width sets its title lighter:
      // it prints so rather than not at all -- layout/blocks.ts allowHeavy, 2 Dec)
      if (headlineHeavy(ma) && !wordForWord(ma.story)) headShare.push(`p${plan.page} ${ma.story.id}`);
      for (const b of plan.placed) {
        if (a === b) continue;
        const mb = b.module;
        // two headlines of about the same size side by side, starting level --
        // they read as one run-on line ("tombstoned")
        if (tombstoned(a, b)) tombstones.push(`p${plan.page} ${ma.story.id}|${mb.story.id}`);
        // a less important story, no wider, with a bigger headline than a more important one
        if (outranks(ma, mb)) hierarchy.push(`p${plan.page} ${mb.story.id}>${ma.story.id}`);
      }
    }
  }
  // a story whose columns end a line apart: white space inside it, however small (5 Nov: most
  // of the Urdu paper's, under the gap check's line and a half)
  // of the paper's own whose columns must end level (the profile's `levelColumns`)
  const uneven = !profile.type.body.levelColumns ? [] : result.plans.flatMap((plan) => plan.placed.filter((p) => p.module.short)
    .map((p) => `p${plan.page} ${p.module.story.id} (${p.module.short} line(s) short)`));
  // ---- style: what a reader sees (layout/style.ts)
  const style = styleChecks(issue, result.plans, chrome.map((c) => ({ top: c.bodyTop, bottom: c.bodyBottom })));
  const lead = result.placed.find((p) => p.page === 1 && p.rank === 1);
  const plotterProblems = warnings;
  // a story's numbers checked again against its release by today's rules (a
  // flag saved when it was written can be stale: "આઠ હજાર 224" read as wrong, 24 Oct)
  const dayReleases = new Map([...store.releases(date), ...store.releases(newsDay(date)), ...(opts.sections ? store.releases(sectionsDay(date)) : [])].map((r) => [storyIdOf(r), r]));
  const recheck = (s: Story) => {
    const r = dayReleases.get(s.id);
    // (a translation too: "Tara Polaris I" written ૧ was flagged, 7 Nov)
    if (!s.factCheck?.startsWith("numbers") || !r) return s.factCheck;
    // (a story written from several reports is checked against them all: 4 Nov, "14.2" in its second report was flagged)
    const all = s.mergedFrom?.length ? s.mergedFrom.map((id) => store.release(id)).filter((x): x is NonNullable<typeof x> => !!x) : [r];
    const n = numbersNotIn(`${s.headline} ${s.deck} ${s.bodies.long}`, all.map((x) => `${x.headline} ${x.subhead} ${x.body}`).join("\n"), r.date);
    return n.length ? (s.translatedFrom ? `numbers not in the ${s.translatedFrom === "en" ? "English" : "Hindi"} release: ${n.join(", ")}` : `numbers not in the release: ${n.join(", ")}`) : undefined;
  };
  // (the layout passes on each story's saved flag: those are the ones checked again)
  const byId = new Map(result.placed.map((p) => [p.story.id, p.story]));
  const seenFact = new Set<string>();
  // (the new engine lengthens stories unattended: their names, dates and quotes are read too)
  const read = modular && !opts.copy ? await checkPlaced(store, result.placed.map((p) => p.story), log) : { found: [], unread: [] as string[], cost: 0 };
  result.spent += read.cost;
  const allFacts = [...result.factChecks, ...result.placed.flatMap((p) => (p.story.factCheck ? [{ story: p.story.id, detail: p.story.factCheck }] : [])), ...read.found]
    .map((f) => { const s = byId.get(f.story); return s && f.detail === s.factCheck ? { ...f, detail: recheck(s) } : f; })
    .filter((f): f is { story: string; detail: string } => !!f.detail && !seenFact.has(`${f.story}|${f.detail}`) && !!seenFact.add(`${f.story}|${f.detail}`));
  // gate 7 compares only builds made from the same inputs by the same engine:
  // after a change to either, the paper is meant to differ
  // (another arrangement on purpose, a repair: compared only with its like)
  const fingerprint = buildFingerprint(store, date) + (modular ? `|planned ${read.found.length}` : "") + (opts.keep ? `|kept ${[...opts.keep.keys()].sort().join("")}` : "") + (opts.seedShift ? `|arrangement ${opts.seedShift}` : "")
    + (opts.mend?.narrowLead ? "|narrow lead" : "");
  // (a copy is meant to differ from the day's paper)
  const previous = opts.copy || opts.sections ? null : store.latestIssue(date);
  const comparable = previous && (previous.report as { fingerprint?: string }).fingerprint === fingerprint;
  const same = comparable ? JSON.stringify(previous.issue) === JSON.stringify(issue) : null;
  const print = await preflight(pdf, issue);
  // every printed character in its own font (fonts/cmap.ts): none left to a fallback face
  const coverage = new Map<string, Set<number>>();
  for (const f of issue.fonts) {
    try { coverage.set(f.id, cmapCoverage(await readFile(assetFile(new URL(f.url, "http://x").pathname)))); } catch { /* the plotter reports a failed font */ }
  }
  const missingGlyphs = new Map<string, Set<string>>(); // char -> where
  for (const page of issue.pages) {
    for (const e of page.elements) {
      if (e.kind !== "text") continue;
      for (const run of typeof e.text === "string" ? [{ text: e.text, font: e.font }] : e.text.map((r) => ({ text: r.text, font: r.font ?? e.font }))) {
        const has = coverage.get(run.font);
        if (!has) continue;
        for (const ch of run.text) {
          const c = ch.codePointAt(0)!;
          if (c < 0x20 || /\s/.test(ch) || c === 0x200c || c === 0x200d || c === 0xad || has.has(c)) continue;
          if (!missingGlyphs.has(ch)) missingGlyphs.set(ch, new Set());
          missingGlyphs.get(ch)!.add(`p${page.number} ${e.articleId ?? e.id}`);
        }
      }
    }
  }
  // every news the editor sent on Telegram printed (2 Nov: his Nita Ambani news went
  // missing), unless he left it out, or a copy prints a customer's article in its place
  const leftOutByHim = droppedBy(store.edits(date));
  const printedIds = new Set(result.placed.map((p) => p.story.id));
  const written = new Set(store.stories(date).map((s) => s.id));
  const old = outdatedTelegram(store, date);
  const unsent = store.releases(date).filter((r) => r.source === "telegram").map((r) => storyIdOf(r))
    .filter((id) => !leftOutByHim.has(id) && !old.has(id) && !opts.copy?.drop?.includes(id) && !printedIds.has(id) && !sameAsOwn.has(id));
  // (one not written as a story at all: named, not laid out again and again -- no arrangement prints it)
  const unwritten = unsent.filter((id) => !written.has(id));
  const gates = [
    { gate: "1 plotter: no overflow, overlap, off-page, failed fonts or images", pass: plotterProblems.length === 0, detail: `${plotterProblems.length} warning(s)` },
    { gate: "F every letter in the paper's own fonts", pass: missingGlyphs.size === 0,
      detail: missingGlyphs.size ? [...missingGlyphs].map(([ch, at]) => `"${ch}" (U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}) in ${[...at].slice(0, 3).join(", ")}`).join("; ") : "ok" },
    { gate: "P print preflight: trim size, fonts embedded, photos sharp enough, nothing off the page", pass: print.every((c) => c.pass),
      detail: print.map((c) => `${c.name} ${c.pass ? "ok" : c.detail}`).join("; ") },
    { gate: "2 no empty space on the page (every column filled to what's below)", pass: result.gaps.length === 0 && uneven.length === 0,
      detail: `${result.gaps.length} empty stretch(es)` + (uneven.length ? `; columns ending uneven: ${uneven.join(", ")}` : "") },
    { gate: "3 no tombstoned headlines", pass: tombstones.length === 0, detail: tombstones.join(", ") || "none" },
    { gate: "3 headline sizes follow importance", pass: hierarchy.length === 0, detail: hierarchy.join(", ") || "ok" },
    { gate: "3 no headline over 30% of its story", pass: headShare.length === 0, detail: headShare.join(", ") || "ok" },
    { gate: "4 the lead on page 1; every story placed or left out with a reason", pass: !!lead,
      detail: `lead ${lead?.story.id ?? "missing"}; left out (no room): ${result.leftOut.map((s) => s.id).join(", ") || "none"}` },
    { gate: "S14 every news sent on Telegram printed", pass: unsent.length === unwritten.length, detail: unsent.filter((id) => !unwritten.includes(id)).join(", ") || "ok" },
    { gate: "S15 every news sent on Telegram written", pass: unwritten.length === 0, detail: unwritten.join(", ") || "ok" },
    // (a copy's customer's articles, every one: 7 Nov's copies left out one or two)
    // (those ticked "always print"; the others print while there's room)
    ...(opts.copy?.extras?.some(alwaysPrinted) ? [{ gate: "S16 every article ticked \"always print\" printed",
      pass: opts.copy.extras.every((x) => !alwaysPrinted(x) || printedIds.has(x.id)),
      detail: opts.copy.extras.filter((x) => alwaysPrinted(x) && !printedIds.has(x.id)).map((x) => x.id).join(", ") || "ok" }] : []),
    // (the stories the editor chose for the front page, and his own lead, all on it: 8 Dec)
    ...(frontIds.length || pinIds.length ? [{ gate: "S17 the stories chosen for the front page (or another page) printed on it",
      pass: [...frontIds.map((id) => [id, 1] as const), ...pinIds].every(([id, n]) => result.placed.some((p) => p.page === n && p.story.id === id)),
      detail: [...frontIds.map((id) => [id, 1] as const), ...pinIds].filter(([id, n]) => !result.placed.some((p) => p.page === n && p.story.id === id)).map(([id, n]) => `${id} (p${n})`).join(", ") || "ok" }] : []),
    { gate: "W no story across the whole page unless the editor allowed it",
      pass: !result.placed.some((p) => p.cols > MAX_STORY_COLS && !p.story.fullWidth),
      detail: result.placed.filter((p) => p.cols > MAX_STORY_COLS && !p.story.fullWidth).map((p) => `p${p.page} ${p.story.id} (${p.cols} columns)`).join(", ") || "ok" },
    { gate: modular ? "6 fact checks: every number, name, place, date and quote in the release" : "6 fact checks: every number in the release", pass: allFacts.length === 0, detail: allFacts.map((f) => `${f.story}: ${f.detail}`).join("; ") || "ok" },
    // (a check the AI couldn't make is not a check passed: 11 Nov. Not mended -- writing again
    // needs the same AI -- the editor reads them; only stories printed in the paper)
    ...(modular && !opts.copy ? [{ gate: "6b names, places, dates and quotes read by the AI", pass: read.unread.length === 0,
      detail: read.unread.length ? `not read (the AI didn't answer): ${read.unread.join(", ")}` : "ok" }] : []),
    ...style.gates,
    { gate: "7 same inputs, same issue", pass: same !== false,
      detail: !previous ? "first build"
        : same === null ? `inputs or engine changed since v${previous.version}: nothing to compare (the next build of the same inputs will be)`
        : same ? "identical to the last build of the same inputs" : "the same inputs and engine gave a different issue: not deterministic" },
  ];
  const confident = (review?.findings ?? []).filter((f) => f.confidence >= 0.8);
  const later = !!opts.reviewLater && !!images && !opts.noReview;
  gates.splice(6, 0, {
    gate: "5 the page reviewer sees no clear problem", pass: later || (confident.length === 0 && !review?.unreviewed.length),
    detail: later ? REVIEW_RUNNING : !review ? "not run (no API key or no page images)"
      : review.unreviewed.length ? `page(s) ${review.unreviewed.join(", ")} not reviewed (the model didn't answer)`
      : confident.map((f) => `p${f.page} ${f.issue} "${f.where.slice(0, 30)}": ${f.note}`).join("; ") || `ok (${review.findings.length} minor note(s))`,
  });
  const ready = gates.every((g) => g.pass);
  const min = (ms: number) => Math.round(ms / 600) / 100;
  const took = {
    preparing: timing.preparing, planning: timing.planning, fitting: timing.fitting, print: timing.print, review: timing.review,
    checks: Date.now() - timing.start - timing.planning - timing.fitting - timing.print - timing.review,
    total: Date.now() - timing.start, fits: fitCalls() - fitsBefore,
    engineMb: Math.round(process.memoryUsage().rss / 2 ** 20), freeMb: Math.round(os.freemem() / 2 ** 20),
  };
  log(`timing: preparing ${min(took.preparing)}m, planning ${min(took.planning)}m, fitting ${min(took.fitting)}m (${took.fits} AI length fits), printing ${min(took.print)}m, ` +
      `page review ${min(took.review)}m, checks ${min(took.checks)}m -- ${min(took.total)}m; memory: engine ${took.engineMb} MB, computer free ${took.freeMb} MB`);

  const report: Omit<BuildReport, "version"> = {
    date, issueNumber, pages: total, ...(modular ? { modular } : {}),
    placed: result.placed.map((p) => ({ page: p.page, story: p.story.id, headline: p.story.headline, variant: p.variant,
                                        cols: p.cols, rank: p.rank, source: p.story.source })),
    whiteSpace,
    leftOut: result.leftOut.map((s) => ({ story: s.id, headline: s.headline })),
    warnings: [...warnings.map((w) => ({ page: w.page, elementId: w.elementId, kind: w.kind, detail: w.detail })), ...checks],
    pdf: outName(pdfPath), fingerprint,
    gates, ready, cost: Math.round((result.spent + planCost + (review?.cost ?? 0)) * 10000) / 10000,
    review: review?.findings ?? [], plan: planEntries,
    style: style.stats,
    timing: took,
  };
  // a copy is the day's paper laid out again: not a new version of it
  const version = opts.copy || opts.sections ? 0 : store.saveIssue(date, issue, report);
  log(`built ${date} v${version}: ${report.placed.length} stories placed, ${report.leftOut.length} left out, ` +
      `${warnings.length} plotter warning(s), ${checks.length} white-space gap(s) -> ${pdfPath}`);
  for (const w of report.warnings.filter((w) => w.kind !== "white-space")) log(`  warning p${w.page} ${w.elementId ?? ""}: ${w.kind} ${w.detail}`);
  log(`gates (${ready ? "READY" : "NOT READY"}, AI cost $${report.cost.toFixed(4)}):`);
  for (const g of gates) log(`  ${g.pass ? "pass" : "FAIL"}  ${g.gate} -- ${g.detail}`);
  for (let n = 1; n <= total; n++) {
    const g = whiteSpace.filter((x) => x.page === n);
    if (g.length) log(`  page ${n}: ${g.length} column gap(s) over 1.5 lines, the tallest ${Math.max(...g.map((x) => x.height))}pt`);
  }
  return { issue, report: { ...report, version }, pages: enginePages };
}

/** A right-to-left paper's page (Urdu): laid out as usual, then every story
 * and ad mirrored across the page -- stories, and the columns inside each,
 * then run right to left -- and its text marked right-to-left, which
 * the plotter sets as such (the chrome is the paper's own art: unmirrored). */
function mirrored(els: Element[], pageWidth: number): Element[] {
  const swap = (a: TextElement["align"]) => (a === "left" || a === undefined ? "right" : a === "right" ? "left" : a);
  return els.map((e) => {
    switch (e.kind) {
      case "line": return { ...e, x1: pageWidth - e.x1, x2: pageWidth - e.x2 };
      case "path": return { ...e, d: e.d.replace(/(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g, (_, x, y) => `${pageWidth - Number(x)} ${y}`) };
      case "text": return { ...e, x: pageWidth - e.x - e.width, align: swap(e.align), direction: "rtl", lang: profile.language.lang };
      default: return { ...e, x: pageWidth - e.x - e.width };
    }
  });
}
