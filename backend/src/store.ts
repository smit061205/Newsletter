// The backend's storage: one SQLite file (Node's built-in node:sqlite, run
// with --experimental-sqlite). Releases as fetched, stories as rewritten,
// ads as booked, every built issue (draft or approved) with its render JSON,
// and editors' edits -- kept, so a rebuild never loses them.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Element, IssueRender } from "@ck/shared/contract";
import { DB_FILE } from "./config.ts";

export interface Release {
  id: number;
  date: string; // ISO day it was published
  url: string;
  office: string; // department or district office ("BY ...")
  headline: string;
  subhead: string;
  body: string; // paragraphs separated by blank lines
  photos: string[]; // local URLs under /media/
  fetchedAt: string;
  /** where it came from: the state's Information Department (the default, for older rows), PIB,
   * the Gujarat CM's office or All India Radio's Gujarati news (ingest/official.ts), the paper's own website (ingest/site.ts) */
  source?: "gujinfo" | "pib" | "cmo" | "air" | "un" | "telegram" | "section" | "site" | "news";
  /** its language: Gujarati (the default), or Hindi or English, which are translated */
  lang?: "gu" | "hi" | "en";
  /** PIB: the ministry that issued it */
  ministry?: string;
  /** PIB: the same release in other languages (their PRIDs) */
  langVersions?: number[];
  /** the 8-page paper's own pages: the section it's news for (profile sections: finance, tech, ...) */
  section?: string;
}

/** The story made from a release: "p<PRID>" for PIB's, "c…" the CM's office's, "a…" All India Radio's, "u…" UN News's,
 * "t…" one sent to the paper's Telegram bot, "w…" the paper's website's, "r<id>" the state's. */
/** An Aavtikal article (the paper's website's explainers), once taken on a day short of news: never printed
 * now, the paper news only (28 Nov: "remove aavtikaal. i want only news"); those already saved are left out. */
export const isAavtikal = (s: { source?: string }) => /\/aavtikal\//.test(s.source ?? "");
export const storyIdOf = (r: Pick<Release, "id" | "source">) => `${({ pib: "p", cmo: "c", air: "a", un: "u", telegram: "t", section: "s", site: "w", news: "n" } as Record<string, string>)[r.source ?? ""] ?? "r"}${r.id}`;

/** Where the 8-page paper's own news (its pages after the day's) is kept: a day of its own beside
 * the paper's, so nothing that makes the day's paper, its copies or its checks ever sees it (3 Nov). */
export const sectionsDay = (date: string) => `${date}+sections`;
/** The news outlets' items for a day's pages (profile `news`), kept apart from its own releases until one is written. */
export const newsDay = (date: string) => `${date}+news`;

/** A message sent to the paper's Telegram bot (ingest/telegram.ts): news text, or a photo for it. */
export interface InboxItem {
  /** Telegram's update number (one per message, in order) */
  id: number;
  /** the message's own number in his chat (the bot's replies point at it) */
  msg?: number;
  chat: number;
  from: string;
  /** when it was sent (seconds since 1970) */
  at: number;
  kind: "text" | "photo";
  text: string;
  /** a photo: where it's kept (/media/telegram/...) */
  photo?: string;
  /** photos sent together as one album */
  album?: string;
  /** a text: the rest of his message just before it (one article sent in parts) */
  cont?: boolean;
  /** a photo: the text item it goes with; 0: with none (he said so) */
  pairedTo?: number;
  /** a photo: the articles the AI looked at it against and found it wasn't (it waits for his next) */
  notOf?: number[];
  /** a photo: the articles the AI looked at it against without being sure (it waits to settle) */
  unsure?: number[];
  /** a photo: he was told its news hasn't come (once) */
  told?: boolean;
  /** a photo: the bot's question about it, waiting for his answer (its message id) */
  asked?: number;
  /** the paper it went into (its day), once it has */
  usedOn?: string;
}

export interface Story {
  id: string;
  releaseId: number | null;
  date: string;
  kicker: string;
  headline: string;
  deck: string;
  bodies: { short: string; medium: string; long: string };
  priority: number; // 1 = lead ... 5 = filler
  page: number | null; // suggested page
  photo: string | null;
  /** every photo the release came with, the main one first (for wider layouts) */
  photos?: string[];
  caption: string;
  source: string; // the release URL it came from
  model: string; // who wrote it ("as-is" when not rewritten)
  needsReview: boolean;
  /** Numbers in the rewrite that aren't in the release, if any. */
  factCheck?: string;
  /** Releases written up together as this one story (a round-up of the same occasion). */
  mergedFrom?: number[];
  /** The editor let it run the full width of the front page. */
  fullWidth?: boolean;
  /** The editor chose it for the front page (8 Dec): it prints there, in the paper and every copy. */
  front?: boolean;
  /** the paper's "તંત્રી સ્થાનેથી" box: a framed story with its title on a ribbon, no photo, one wide column (build.ts) */
  editorsColumn?: boolean;
  /** a followed company's news the day's pages keep in, never held for room (build.ts, 11 Dec: "we need to cover all the companies") */
  keep?: boolean;
  /** local government news (the state's, cities', districts' and villages' own bodies), written every day (editorial/news.ts, 13 Dec) */
  local?: boolean;
  /** its picture is its company's logo (build.ts, 12 Dec), never kept on the story */
  logo?: boolean;
  /** Translated from another language (its code, e.g. "hi"): the editor checks it against the original. */
  translatedFrom?: string;
  /** the 8-page paper's section page it's for (profile sections), the day's paper's stories have none */
  section?: string;
  /** a customer's article for the copies: its body shortened for the day, longest first
   * (editorial/shorten.ts), and whether its own whole body may print too; its title never changes */
  cuts?: { bodies: string[]; whole: boolean };
  /** the paper's colour (layout/looks.ts, the colourBoxes switch, on by default): a lesser story's soft background
   * or coloured border, and its sub-heading on a coloured ground, under the headline or moved into the text */
  look?: Look;
  /** a customer's article in a copy: where its photos and sub-heading go, each copy its own (editorial/copies.ts, 9 Dec) */
  arrange?: Arrange;
  /** a customer's article: the page (from 1) the editor chose for it, in every copy (9 Dec; page 1 is `front`) */
  onPage?: number;
  /** a customer's article printed exactly as given: its whole text and all its photos (9 Dec) */
  exact?: boolean;
}

/** Where a customer's article's photos go (beside the text on the left or right, or across it under
 * its headline: never above it, the editor, 9 Dec) and its sub-heading (under the headline, on a coloured band, in a box at
 * the top or in the middle of the text): each copy its own (the editor, 9 Dec). */
export interface Arrange {
  photo?: "right" | "left" | "below";
  deck?: "under" | "band" | "top" | "middle";
}

/** A story's look (layout/looks.ts): colours as #rrggbb. */
export interface Look {
  /** a soft background behind the whole story */
  tint?: string;
  /** a coloured line round the whole story */
  border?: string;
  /** its sub-heading on a coloured ground: under the headline, at the top of its first two
   * columns, or in the middle of them */
  deck?: "band" | "top" | "middle";
  /** that ground's colour, and its edge's (a deeper one) */
  deckFill?: string;
  deckEdge?: string;
}

/** Always printed: news the editor sent the paper's Telegram bot, and a copy's
 * fixed article (a customer's, editorial/copies.ts). */
export const alwaysPrinted = (s: Pick<Story, "source">) => !!s.source && (s.source.startsWith("telegram:") || s.source.startsWith("fixed:"));
/** Printed as the customer gave it: a copy's article is never reworded or left without its photo,
 * its title and sub-heading never changed; its body may print shortened to fit (Story.cuts, 7 Nov).
 * A ticked one ("fixed:") prints in every copy; one not ticked ("given:") while there's room. */
export const wordForWord = (s: Pick<Story, "source">) => !!s.source && (s.source.startsWith("fixed:") || s.source.startsWith("given:"));

export type StepName = "fetch" | "rewrite" | "topup" | "fill" | "build" | "sections";
/** How far a step has got: `done` of `total`, in words, with the item in hand (a headline, a page). */
export interface Progress { done: number; total: number; label: string; item?: string }
export interface JobStep {
  name: StepName;
  status: "waiting" | "running" | "done" | "failed" | "skipped";
  startedAt?: string; endedAt?: string;
  log: string[];
  error?: string;
  progress?: Progress;
  /** how long its parts took, in seconds, as they finish (the newsroom's time meter) */
  parts?: { name: string; seconds: number }[];
}
export interface Job {
  id: number;
  date: string;
  /** who started it: the 8 PM run, or someone in the newsroom */
  by: "schedule" | "newsroom" | "cli";
  status: "running" | "done" | "failed";
  startedAt: string; endedAt?: string;
  steps: JobStep[];
}

export interface Ad {
  id: string;
  date: string;
  page: number;
  x: number; y: number; width: number; height: number; // contract px
  url: string;
  /** false: the layout may place it (layout/ads.ts); otherwise it's booked at x, y */
  pinned?: boolean;
  /** where along the foot of its page the editor wants it (the layout keeps it there); none: the layout's choice, on the right */
  place?: "left" | "middle" | "right";
  /** where on the page the editor put it: its first column (0 = left) and its top, in cm under
   * the top of the page's news; none: along the foot (`place`) */
  at?: { col: number; topCm: number };
  /** drawn in its place, positioned with its top-left at (0, 0): a box the paper makes itself, never
   * booked or kept (the MLAs' birthday card, editorial/birthdays.ts) */
  elements?: Element[];
}

export interface Edit {
  issueDate: string;
  storyId: string;
  /** e.g. {"headline": "..."}, {"box": {x,y,width,height}}, {"drop": true}, {"swapWith": "<story id>"} */
  change: Record<string, unknown>;
  at: string;
}

const DB_PATH = DB_FILE;

export class Store {
  db: DatabaseSync;

  constructor(file = DB_PATH) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // several processes write it a moment apart (copy workers merging their AI work back, the
    // hourly collection): one finding it busy waits a little instead of failing
    this.db.exec("pragma busy_timeout = 15000");
    this.db.exec(`
      create table if not exists releases (id integer primary key, date text, json text);
      create table if not exists stories (id text primary key, date text, json text);
      create table if not exists ads (id text primary key, date text, json text);
      create table if not exists issues (date text, version integer, status text, built_at text, json text,
                                         report text, primary key (date, version));
      create table if not exists edits (n integer primary key autoincrement, issue_date text, json text);
      create table if not exists fitted (key text primary key, json text);
      create table if not exists jobs (id integer primary key autoincrement, date text, json text);
      create table if not exists settings (key text primary key, json text);
      create table if not exists inbox (id integer primary key, date text, json text);
    `);
  }

  private put(table: string, id: string | number, date: string, value: unknown) {
    this.db.prepare(`insert or replace into ${table} (id, date, json) values (?, ?, ?)`).run(id, date, JSON.stringify(value));
  }
  private all<T>(table: string, date: string): T[] {
    return this.db.prepare(`select json from ${table} where date = ? order by rowid`).all(date)
      .map((r) => JSON.parse((r as { json: string }).json) as T);
  }

  /** The Telegram inbox, oldest first (`unused`: only what no paper has taken yet). */
  inbox(unused = false): InboxItem[] {
    return this.db.prepare(`select json from inbox ${unused ? "where date = ''" : ""} order by id`).all()
      .map((r) => JSON.parse((r as { json: string }).json) as InboxItem);
  }
  putInbox(item: InboxItem) { this.put("inbox", item.id, item.usedOn ?? "", item); }

  hasRelease(id: number) {
    return !!this.db.prepare("select 1 from releases where id = ?").get(id);
  }
  putRelease(r: Release) { this.put("releases", r.id, r.date, r); }
  releases(date: string) { return this.all<Release>("releases", date); }
  release(id: number): Release | null {
    const row = this.db.prepare("select json from releases where id = ?").get(id) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : null;
  }

  putStory(s: Story) { this.put("stories", s.id, s.date, s); }
  stories(date: string) { return this.all<Story>("stories", date); }
  deleteStory(id: string) { this.db.prepare("delete from stories where id = ?").run(id); }
  deleteRelease(id: number) { this.db.prepare("delete from releases where id = ?").run(id); }
  story(id: string): Story | null {
    const row = this.db.prepare("select json from stories where id = ?").get(id) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : null;
  }

  putAd(a: Ad) { this.put("ads", a.id, a.date, a); }
  ads(date: string) { return this.all<Ad>("ads", date); }

  addEdit(e: Edit) {
    this.db.prepare("insert into edits (issue_date, json) values (?, ?)").run(e.issueDate, JSON.stringify(e));
  }
  edits(date: string): Edit[] {
    return this.db.prepare("select json from edits where issue_date = ? order by n").all(date)
      .map((r) => JSON.parse((r as { json: string }).json));
  }

  /** A story body rewritten to a length (cached, so a rebuild doesn't pay twice). */
  fitted(key: string): { body: string; model: string; factCheck?: string } | null {
    const row = this.db.prepare("select json from fitted where key = ?").get(key) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : null;
  }
  /** Every version kept under a key with `story|` in it: the day's paper's and every copy's (a
   * copy's lengths, editorial/ladder.ts). */
  fittedOf(story: string): { key: string; value: { body: string; model: string; factCheck?: string } }[] {
    return (this.db.prepare("select key, json from fitted where instr(key, ?) > 0").all(`${story}|`) as { key: string; json: string }[])
      .map((r) => ({ key: r.key, value: JSON.parse(r.json) }));
  }
  /** A version kept under `key` by any copy (copy<n>|key). */
  fittedInCopies(key: string): { body: string; model: string; factCheck?: string } | null {
    const row = this.db.prepare("select json from fitted where key like 'copy%' and substr(key, instr(key, '|') + 1) = ? limit 1").get(key) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : null;
  }
  putFitted(key: string, value: { body: string; model: string; factCheck?: string }) {
    this.db.prepare("insert or replace into fitted (key, json) values (?, ?)").run(key, JSON.stringify(value));
  }

  /** A story's fitted versions dropped (one failed a check, and the page may print a cut of any): the next fit writes them anew. */
  forgetFitted(story: string) {
    this.db.prepare("delete from fitted where substr(key, 1, ?) = ?").run(story.length + 1, `${story}|`);
  }

  /** A pipeline run (pipeline.ts): its steps, their logs and outcome. */
  newJob(date: string, job: Omit<Job, "id">): Job {
    const r = this.db.prepare("insert into jobs (date, json) values (?, ?)").run(date, JSON.stringify(job));
    const saved = { ...job, id: Number(r.lastInsertRowid) };
    this.putJob(saved);
    return saved;
  }
  putJob(job: Job) { this.db.prepare("update jobs set json = ? where id = ?").run(JSON.stringify(job), job.id); }
  job(id: number): Job | null {
    const row = this.db.prepare("select json from jobs where id = ?").get(id) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : null;
  }
  jobs(date?: string, limit = 20): Job[] {
    const rows = date ? this.db.prepare("select json from jobs where date = ? order by id desc limit ?").all(date, limit)
      : this.db.prepare("select json from jobs order by id desc limit ?").all(limit);
    return rows.map((r) => JSON.parse((r as { json: string }).json));
  }

  /** The newsroom's settings (Settings screen), each a JSON value. */
  setting<T>(key: string, fallback: T): T {
    const row = this.db.prepare("select json from settings where key = ?").get(key) as { json: string } | undefined;
    return row ? JSON.parse(row.json) : fallback;
  }
  putSetting(key: string, value: unknown) {
    this.db.prepare("insert or replace into settings (key, json) values (?, ?)").run(key, JSON.stringify(value));
  }

  saveIssue(date: string, issue: IssueRender, report: unknown): number {
    const last = this.db.prepare("select max(version) v from issues where date = ?").get(date) as { v: number | null };
    const version = (last?.v ?? 0) + 1;
    this.db.prepare("insert into issues (date, version, status, built_at, json, report) values (?, ?, 'draft', ?, ?, ?)")
      .run(date, version, new Date().toISOString(), JSON.stringify(issue), JSON.stringify(report));
    return version;
  }
  /** One saved version of a day's issue. */
  issueVersion(date: string, version: number): { version: number; status: string; issue: IssueRender; report: unknown } | null {
    const row = this.db.prepare("select version, status, json, report from issues where date = ? and version = ?")
      .get(date, version) as { version: number; status: string; json: string; report: string } | undefined;
    return row ? { version: row.version, status: row.status, issue: JSON.parse(row.json), report: JSON.parse(row.report) } : null;
  }
  /** A saved issue's report brought up to date (the page review, run after it). */
  updateReport(date: string, version: number, report: unknown) {
    this.db.prepare("update issues set report = ? where date = ? and version = ?").run(JSON.stringify(report), date, version);
  }
  latestIssue(date: string): { version: number; status: string; issue: IssueRender; report: unknown } | null {
    const row = this.db.prepare("select version, status, json, report from issues where date = ? order by version desc limit 1")
      .get(date) as { version: number; status: string; json: string; report: string } | undefined;
    return row ? { version: row.version, status: row.status, issue: JSON.parse(row.json), report: JSON.parse(row.report) } : null;
  }
  latestDate(): string | null {
    const row = this.db.prepare("select date from issues order by date desc, version desc limit 1").get() as { date: string } | undefined;
    return row?.date ?? null;
  }
  approve(date: string, version: number) {
    this.db.prepare("update issues set status = 'approved' where date = ? and version = ?").run(date, version);
  }
}
