// The editor's own articles in the day's paper, word for word (28 Oct: the
// same as the copies' articles, editorial/copies.ts, for the paper itself).
// Each has its title, sub-heading, text and photos (up to four, side by side or two above two);
// given more than one title, sub-heading or text, the paper prints the first. They're kept beside the day's photos
// (media/<date>/articles.json) and go into the paper as stories of their own:
// never reworded, cut, held back or left without their photo (store.ts
// wordForWord, alwaysPrinted). The copies have their own; so does each sister paper
// worked on as its own (sister.ts), kept in its folder and printed in it alone.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "../config.ts";
import { sisterDir } from "../sister.ts";
import type { Story } from "../store.ts";
import type { Article } from "./copies.ts";
import { profile } from "../profile.ts";
const MIN_WORDS = profile.editorial.minWords;

/** The most words in an article's title: a headline, not a paragraph (the editor, 9 Dec). */
export const TITLE_MOST = 25;

const fileOf = (date: string, sister?: string) =>
  sister ? path.join(sisterDir(sister), "articles", `${date}.json`) : path.join(MEDIA_DIR, date, "articles.json");

/** The day's own articles (none if the editor added none): Capital Kranti's, or `sister`'s. */
export function paperArticles(date: string, sister?: string): Article[] {
  const file = fileOf(date, sister);
  if (!existsSync(file)) return [];
  try { return JSON.parse(readFileSync(file, "utf8")) as Article[]; } catch { return []; }
}

/** A photo as the newsroom sends it: a new one's file, or one already saved. */
export type GivenPhoto = { name: string; base64: string } | { url: string };
/** An article as the newsroom sends it. */
export interface GivenArticle { titles?: string[]; decks?: string[]; bodies?: string[]; photos?: GivenPhoto[]; must?: boolean;
  /** on every copy's front page (8 Dec): printed in every copy, as one ticked "always print" */
  front?: boolean;
  /** the page (from 1) it prints on in every copy (9 Dec): 1 is the front page; none, any page in turn */
  page?: number;
  /** printed exactly as given: its whole text and all its photos, never shortened (9 Dec) */
  exact?: boolean }

/** Articles from the newsroom, checked, their new photos saved with the day's
 * (`prefix` names the files: the copies' and the paper's apart). A string is what's wrong. */
/** The most articles taken at once (a 4-page copy holds about 30 stories in all). */
const MOST_ARTICLES = 30;

export async function takeArticles(date: string, given: GivenArticle[], prefix: string): Promise<Article[] | string> {
  const articles: Article[] = [];
  const line = (x: string) => x.replace(/\s+/g, " ").trim();
  // (every one given is printed: 7 Nov, 16 given and the first 10 taken without a word)
  if (given.length > MOST_ARTICLES) return `at most ${MOST_ARTICLES} articles at a time`;
  for (const [k, a] of given.entries()) {
    const titles = (a.titles ?? []).map(line).filter(Boolean).slice(0, 12);
    const bodies = (a.bodies ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 12);
    // (nothing dropped without a word)
    if ((a.titles ?? []).filter((x) => x.trim()).length > 12 || (a.bodies ?? []).filter((x) => x.trim()).length > 12 || (a.photos ?? []).length > 12) {
      return `article ${k + 1}: at most 12 titles, 12 texts and 12 photos`;
    }
    if (!titles.length || !bodies.length) return `article ${k + 1} needs its text and at least one title`;
    // a word whose letters were lost on the way (22 Nov: "ક્રાઇમ બ્રાંચ" pasted as "િાઇમ બ્ાાંચ", from
    // a press note): it can't print, and only he knows what it said -- he's asked to type it again
    const broken = [...titles, ...(a.decks ?? []), ...bodies].map(brokenWord).find(Boolean);
    if (broken) return `લેખ ${k + 1}: "${broken}" શબ્દના અક્ષર તૂટેલા છે (કોઈ અક્ષર ખૂટે છે). કૃપા કરીને આ શબ્દ ફરીથી લખો.`;
    // a title longer than a headline, or a text too short for a story (the editor, 9 Dec: a 38-word title over
    // 65 words of text printed as a tower of headline): he's asked for a shorter title or a longer text
    const words = (x: string) => x.split(/\s+/).filter(Boolean).length;
    const long = titles.findIndex((t) => words(t) > TITLE_MOST);
    if (long >= 0) return `લેખ ${k + 1}: શીર્ષક ${long + 1} બહુ લાંબું છે (${words(titles[long])} શબ્દ). ${TITLE_MOST} શબ્દ સુધીનું ટૂંકું શીર્ષક લખો; બાકીની વાત લખાણમાં કે પેટા-શીર્ષકમાં મૂકો.`;
    const short = bodies.findIndex((b) => words(b) < MIN_WORDS);
    if (short >= 0) return `લેખ ${k + 1}: લખાણ ${short + 1} બહુ ટૂંકું છે (${words(bodies[short])} શબ્દ). છાપામાં ઓછામાં ઓછા ${MIN_WORDS} શબ્દનો લેખ છપાય છે.`;
    const dir = path.join(MEDIA_DIR, date);
    await mkdir(dir, { recursive: true });
    const photos: string[] = [];
    for (const [i, p] of (a.photos ?? []).slice(0, 12).entries()) {
      if ("url" in p) { if (/^\/media\/[\w./-]+$/.test(p.url) && !p.url.includes("..")) photos.push(p.url); continue; }
      const name = `${prefix}-${k + 1}-${i + 1}-${p.name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
      await writeFile(path.join(dir, name), Buffer.from(p.base64, "base64"));
      photos.push(`/media/${date}/${name}`);
    }
    const page = Number.isInteger(a.page) && a.page! >= 1 && a.page! <= 8 ? a.page! : undefined;
    const front = !!a.front || page === 1;
    articles.push({ titles, decks: (a.decks ?? []).map(line).filter(Boolean).slice(0, 12), bodies, photos,
                    ...(a.must || front || page || a.exact ? { must: true } : {}), ...(front ? { front: true } : {}),
                    ...(page && page > 1 ? { page } : {}), ...(a.exact ? { exact: true } : {}) });
  }
  return articles;
}

/** The first word of `text` with a Gujarati or Devanagari vowel sign or virama that follows no letter
 * it can go on (a sign at a word's start, two vowel signs in a row, a vowel sign after a virama):
 * a word whose letters were lost in copying. */
export function brokenWord(text: string): string | null {
  // (the sign's letter: a consonant or nukta; a vowel sign may also follow a virama only through a consonant)
  const ORPHAN = /(?<![ક-હ઼ૹक-ह़क़-य़])[ા-્ૢૣा-्ॢॣ]/u;
  for (const word of text.split(/\s+/)) {
    const w = word.replace(/[‌‍]/g, "");
    if (ORPHAN.test(w)) return word.replace(/^[^઀-૿ऀ-ॿ\w]+|[^઀-૿ऀ-ॿ\w]+$/g, "");
  }
  return null;
}

/** The day's own articles saved (an empty list takes them out of the paper). */
export async function savePaperArticles(date: string, articles: Article[], sister?: string): Promise<void> {
  await mkdir(path.dirname(fileOf(date, sister)), { recursive: true });
  await writeFile(fileOf(date, sister), JSON.stringify(articles, null, 2));
}

/** The day's own articles as the paper prints them: each a story of its own, kept whole. */
/** Text pasted from WhatsApp, as it should print: no "*" of its bold (or "_" "~" of its other marks),
 * no line of dots between its parts (18 Nov: "*રોટે. શશીન મેવાડા*" printed with its stars). */
export const unmarked = (t: string) => t.replace(/[*~]/g, "").replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,:;!?])/gu, "$1$2")
  .split("\n").filter((l) => !/^[\s.…_\-–—=]+$/.test(l) || !l.trim()).join("\n");

/** The most photos the paper prints with one of the editor's own articles (side by side). */
const PAPER_PHOTOS = 4;

export function paperArticleStories(date: string): Story[] {
  return paperArticles(date).map((a, i) => {
    const body = unmarked(a.bodies[0] ?? "").split(/\n+/).map((p) => p.trim()).filter(Boolean).join("\n\n");
    // (all its photos, up to four (two above two), as a copy's article prints them -- 29 Nov, the developer:
    // "i want to add multiple images to the articles"; the layout sets as many as the story's length carries)
    const photos = a.photos.slice(0, PAPER_PHOTOS);
    const photo = photos[0] ?? null;
    return { id: `z-paper-${i + 1}`, releaseId: null, date, kicker: "", headline: unmarked(a.titles[0] ?? "").trim(), deck: unmarked(a.decks[0] ?? "").trim(),
             bodies: { long: body, medium: body, short: body }, priority: 2, page: null, photo, photos, caption: "",
             source: "fixed:paper", model: "as-is", needsReview: false };
  });
}
