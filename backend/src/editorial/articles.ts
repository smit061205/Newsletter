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
import { env, openRouter } from "./rewrite.ts";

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
  // an article given in English (or Hindi) put into the paper's Gujarati as it's saved (10 Dec: the INS Surat
  // article printed in English); a sister paper's stay in its own language
  if (!prefix.startsWith("paper-") && profile.language.lang === "gu") {
    for (const [k, a] of articles.entries()) {
      if (!foreign([...a.titles, ...a.decks, ...a.bodies].join(" "))) continue;
      const got = await inGujarati(a).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      if (typeof got === "string") return `લેખ ${k + 1} અંગ્રેજીમાં છે અને તેનું ગુજરાતી કરી ન શકાયું (${got}). થોડી વાર પછી ફરી સાચવો.`;
      articles[k] = { ...a, ...got };
    }
  }
  return articles;
}

/** Mostly letters of another script than Gujarati's: English (Latin) or Hindi (Devanagari). */
export function foreign(text: string): boolean {
  const gu = (text.match(/[\u0A80-\u0AFF]/g) ?? []).length;
  const other = (text.match(/[A-Za-z\u0900-\u097F]/g) ?? []).length;
  return other > 40 && other > 2 * gu;
}

/** An article's titles, sub-headings and texts in Gujarati: whole, every fact and number kept, nothing added or cut. */
async function inGujarati(a: Article): Promise<Pick<Article, "titles" | "decks" | "bodies">> {
  const key = env("OPENROUTER_API_KEY");
  if (!key) throw new Error("no AI key");
  const res = await openRouter({
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "Capital Kranti backend" },
    body: JSON.stringify({
      model: env("OPENROUTER_TRANSLATE_MODEL") ?? profile.editorial.translateModel, temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "You translate a Gujarati newspaper's article into natural newspaper Gujarati. Translate ALL of it: " +
          "every paragraph, fact, name, date and number, in the same order and paragraphs; add nothing, leave nothing out, never shorten. " +
          "Gujarati script throughout: names, ranks and titles as Gujarati papers write them (Chief Minister Shri Bhupendra Patel = " +
          "મુખ્યમંત્રી શ્રી ભૂપેન્દ્ર પટેલ, Indian Navy = ભારતીય નૌકાદળ); only well-known abbreviations (ISRO, AI) may stay in English letters. " +
          "Headlines are written in title form, not capitals. Answer JSON: {\"titles\": [...], \"decks\": [...], \"bodies\": [...]}, " +
          "each list as long as the one given, in its order; paragraphs in a body separated by a blank line." },
        { role: "user", content: JSON.stringify({ titles: a.titles, decks: a.decks, bodies: a.bodies }) },
      ],
    }),
  }, 240);
  if (!res.ok) throw new Error(`AI ${res.status}`);
  const data = (await res.json()) as { choices: { message: { content: string } }[] };
  const out = JSON.parse(data.choices[0].message.content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")) as Pick<Article, "titles" | "decks" | "bodies">;
  const same = (x: unknown, n: number) => Array.isArray(x) && x.length === n && x.every((t) => typeof t === "string" && t.trim());
  if (!same(out.titles, a.titles.length) || !same(out.decks, a.decks.length) || !same(out.bodies, a.bodies.length)) throw new Error("the translation came back incomplete");
  if ([...out.titles, ...out.bodies].some((t) => foreign(t))) throw new Error("the translation wasn't in Gujarati");
  return { titles: out.titles.map((t) => t.replace(/\s+/g, " ").trim()), decks: out.decks.map((t) => t.replace(/\s+/g, " ").trim()), bodies: out.bodies.map((t) => t.trim()) };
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
             source: "fixed:paper", model: "as-is", needsReview: false,
             // (the page the editor chose for it, as a copy's article: 15 Dec, the developer, "the same power as in copies")
             ...(a.front ? { front: true } : a.page && a.page > 1 ? { onPage: a.page } : {}) };
  });
}
