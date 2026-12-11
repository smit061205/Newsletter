// The newsroom's link to the backend on this computer (backend/src/server.ts).
// The browser calls it directly: both run here, on 127.0.0.1.

export type StepName = "fetch" | "rewrite" | "topup" | "fill" | "build" | "sections";
export interface Progress { done: number; total: number; label: string; item?: string }
export interface JobStep { name: StepName; status: "waiting" | "running" | "done" | "failed" | "skipped"; startedAt?: string; endedAt?: string; log: string[]; error?: string; progress?: Progress;
  /** how long its parts took (seconds), as they finish */
  parts?: { name: string; seconds: number }[] }
export interface Job { id: number; date: string; by: string; status: "running" | "done" | "failed"; startedAt: string; endedAt?: string; steps: JobStep[] }
export interface Gate { gate: string; pass: boolean; detail: string }
export interface Report {
  date: string; version: number; issueNumber: number; pages: number; ready: boolean; cost: number; gates: Gate[];
  placed: { page: number; story: string; headline: string; cols: number; rank: number; source: string }[];
  leftOut: { id: string; headline: string; reason?: string }[];
  /** the AI editorial plan's rank and reason per story */
  plan?: { id: string; rank: number; reason: string }[];
  whiteSpace?: { page: number; col: number; height: number; y: number }[];
}
/** What's on each page, to take out, and what was (the Paper screen, 10 Dec). */
export interface PageItem { id: string; kind: "story" | "article" | "column" | "ad" | "card"; label: string; image?: string }
export interface PageItems { pages: { number: number; items: PageItem[] }[]; removed: PageItem[]; outOfColumn: { id: string; label: string }[]; noColumn: boolean }
export interface IssueInfo { date: string; version: number; status: string; report: Report;
  /** the 8-page paper was made from this version too (its PDF: /api/issues/<date>/pdf8) */
  eight?: boolean;
  /** and its pages kept for the CorelDRAW PDF (/api/issues/<date>/editable8.pdf) */
  eightEditable?: boolean }
export interface Status {
  today: string; now: string; runAt: string; autoRun: boolean; nextRun: string | null;
  running: Job | null; lastJob: Job | null; openrouterKey: boolean; aiOutOfMoney?: boolean;
  lang: "gu" | "en"; onboarded: boolean; inrPerUsd: number; inrAuto: boolean; inrUpdated: string; notify: boolean; newEngine: boolean; siteUrl: string;
  /** what a story costs in each kind of copy (US$), learned from real batches, and a copy's minutes */
  costRates: Record<string, number>; copyMinutes: number; samplesOn: boolean;
  issue: { version: number; status: string; ready?: boolean; issueNumber?: number } | null; version: string;
  /** the paper this newsroom is working on; `sister`: one of its sister papers, worked on as its own */
  paper: { id: string; name: string; kickers?: boolean; sister?: string; lang?: PaperLang };
  /** the sister papers */
  editions: Edition[];
}
export interface ArchiveRow { date: string; version: number; status: string; issueNumber?: number; ready?: boolean; cost?: number; stories: number; pages?: number }
export interface ReleaseRow {
  id: number; source: string; lang: string; ministry: string; headline: string; url: string; photos: string[]; body: string;
  story: string | null; inPaper: boolean; translated: boolean; roundUp: boolean;
}
export interface StoryRow {
  id: string; releaseId: number | null; date: string; kicker: string; headline: string; deck: string;
  bodies: { long: string; medium: string; short: string }; priority: number; photo: string | null; photos?: string[];
  caption: string; source: string; model: string; factCheck?: string; translatedFrom?: string; mergedFrom?: number[];
  dropped: boolean; edited: boolean; page: number | null; cols: number | null; fullWidth?: boolean; front?: boolean;
  /** the followed company it's about (the Companies screen), and its page in the 8-page paper's own pages (5 to 8) */
  company?: string | null; page8?: number | null;
}
export type AdPlace = "left" | "middle" | "right";
/** Where on its page an ad goes: its first column (0 = left) and its top, in cm under the top of the news. */
export interface AdAt { col: number; topCm: number }
export interface AdRow { id: string; date: string; page: number; width: number; height: number; url: string;
  /** where along the foot of its page (a booking), or anywhere on it; a sample: whether it's printed */
  place?: AdPlace; at?: AdAt; inUse: boolean;
  /** a stand-in from the reference issue, not a booking */
  sample: boolean;
  /** every day the booking runs */
  days: string[] }
export interface Settings { runAt: string; autoRun: boolean; openrouterKey: boolean; lang: "gu" | "en"; onboarded: boolean; inrPerUsd: number;
  inrAuto: boolean; inrUpdated: string; notify: boolean; newEngine: boolean; colourBoxes: boolean; siteUrl: string; editions: Edition[]; editionsAuto: boolean;
  /** the paper's Telegram bot (news the editor sends it): none set up, or its name, the code a new person sends it, who's let in */
  telegram?: { token: false } | { token: true; bot: string | null; busy?: boolean; code: string; chats: { id: number; name: string }[]; waiting: number } }
/** A language the paper's copies and sister papers come in. */
export type PaperLang = "gu" | "hi" | "ur";
/** A sister paper: the day's paper under another name, maybe in another language. */
export interface Edition { id: string; name: string; lang: PaperLang }
/** The page in centimetres, its columns, each page's room for stories (/api/layout). */
export interface PageLayout { widthCm: number; heightCm: number; columns: number; leftCm: number; columnCm: number; gutterCm: number;
  pages: { page: number; topCm: number; bottomCm: number }[] }
export type Reword = "headline" | "headlineDeck" | "all";
export type Shuffle = "keepLead" | "anywhere" | "samePage";
/** Another paper's design for a copy: one PDF, its title, headers and footer on its pages (backend/src/export/designs.ts). */
export interface PaperDesign { id: string; /** the file it came from */ name: string; pages: number;
  /** what fitting it to the paper's pages does (backend export/fit.ts): its page trimmed (from its size, mm), its title or footer moved or made smaller */
  fitted?: { trimmed?: [number, number]; title?: "lifted" | "smaller"; footer?: "lowered" | "smaller"; larger?: boolean } }
export interface PaperDesigns { designs: PaperDesign[]; /** copy number -> design id */ copies: Record<string, string> }
export interface CopiesRun { kind: "copies" | "editions"; date: string; count: number; reword: Reword; shuffle: Shuffle; lang: PaperLang;
  /** copies of the 8-page paper */
  pages?: number;
  status: "running" | "done" | "failed" | "stopped"; startedAt: string; endedAt?: string; done: number;
  files: { n: number; id?: string; name?: string; lang: PaperLang; ready: boolean; pages: number }[]; cost: number; log: string[]; error?: string;
  /** how far it has got, 0-1, page by page; and each copy's own progress and what it's doing */
  share?: number; parts?: Record<string, { share: number; what: string }>;
  /** the time meter: the wording, and each one's layout (seconds) */
  times?: { name: string; seconds: number }[];
  /** an article in every copy, word for word: its titles and photos taken in turn */
  /** articles in every copy, word for word (copies made before 27 Oct: `extra`, one article) */
  articles?: CopyArticle[];
  extra?: { body: string; deck?: string; titles: string[]; photos: string[] } }
/** An article in every copy: the copies go through its titles, sub-headings, texts and photos in turn. */
/** An MLA from the paper's list (backend editorial/birthdays.ts). */
export interface Mla { id: string; name: string; born?: string; seat?: string; party?: string; email?: string;
  photo?: { url: string; credit?: string; from: "wikipedia" | "editor" }; noPhoto?: string }
export interface MlaMail { to: string; subject: string; body: string }
/** A birthday coming up, its mail drafted, and when that mail was sent (null: not yet). */
export interface Birthday { date: string; age: number; mla: Mla; mail: MlaMail; sent: string | null }
/** The paper's own mail, the birthday mails sent from it: its address, and whether its app password is set. */
export interface MailAccount { from: string | null; password: boolean }
export interface MlaBook { at: string | null; paperDate: string; mlas: Mla[]; upcoming: Birthday[]; account: MailAccount;
  /** the card prints in the day's paper (the Birthdays screen's switch) */
  print: boolean }
export interface CopyArticle { titles: string[]; decks: string[]; bodies: string[]; photos: string[]; must?: boolean; front?: boolean;
  /** the page it prints on in every copy (9 Dec), and printed exactly as given */
  page?: number; exact?: boolean }

/** A batch's share done (0-1), and minutes left from how fast it has gone so far (or `guess` before it knows). */
export function batchProgress(run: CopiesRun, guess: number): { share: number; minutes: number } {
  const share = run.share ?? run.done / Math.max(1, run.count);
  const elapsed = (Date.now() - Date.parse(run.startedAt)) / 60_000;
  const minutes = share > 0.05 ? (elapsed * (1 - share)) / share : Math.max(1, guess - elapsed);
  return { share, minutes: Math.max(1, Math.round(minutes)) };
}

export const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://127.0.0.1:4000";

// The paper the newsroom is on (the developer, 5 Nov: "like changing profiles in netflix"):
// Capital Kranti, or one of its sister papers worked on as its own -- every call says which
// (backend/src/sister.ts). Kept in this browser; switching reloads the newsroom.
const PAPER_KEY = "ck-paper";
/** The sister paper being worked on, or null (Capital Kranti). */
export function openPaper(): string | null {
  try { return typeof window === "undefined" ? null : localStorage.getItem(PAPER_KEY); } catch { return null; }
}
/** Work on a sister paper (an id), or go back to Capital Kranti (null): the newsroom starts again on it. */
export function switchPaper(id: string | null) {
  try { if (id) localStorage.setItem(PAPER_KEY, id); else localStorage.removeItem(PAPER_KEY); } catch {}
  window.location.href = "/newsroom";
}
/** An engine path on the open paper. */
const onPaper = (path: string) => {
  const id = openPaper();
  return id && path.startsWith("/api/") ? `${path}${path.includes("?") ? "&" : "?"}paper=${encodeURIComponent(id)}` : path;
};

/** A backend call; its error message (in plain words) when it fails. */
export async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BACKEND}${onPaper(path)}`, {
      ...init,
      ...(init?.json !== undefined ? { method: init.method ?? "POST", body: JSON.stringify(init.json), headers: { "content-type": "application/json" } } : {}),
    });
  } catch {
    throw new Error("The Capital Kranti engine isn't answering. Open the Capital Kranti app (or restart the computer) and try again.");
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  // (a sister paper taken out of the list: back to Capital Kranti)
  if (res.status === 404 && openPaper() && data?.error === `no paper ${openPaper()}`) switchPaper(null);
  if (!res.ok) throw new Error((data && data.error) || `the engine answered ${res.status}`);
  return data as T;
}

/** A file the backend serves (page images, photos, the PDF) -- or, for the
 * paper's own art (/chrome/..., /fonts/...), one the newsroom serves itself. */
export const media = (path: string) => (/^https?:/.test(path) ? path : /^\/(media|api)\//.test(path) ? `${BACKEND}${onPaper(path)}` : path);
