// More news for a short day (28 Nov, the developer: "remove aavtikaal. i want only news. you can add
// more news sources if you want"): when the official news, the editor's Telegram news, the website's
// and the translations leave the pages short, the news outlets' Gujarat and India items (profile
// `news`, read by ingest/sections.ts ingestNews where their robots rules allow it) fill them.
//
//   1. the candidates: the day's items not written yet
//   2. the AI picks the news, Gujarat's first, each a different event, none the same news as a story
//      the paper has already (the official sources' are the record)
//   3. each pick is written as the paper's own story from the facts of every report of it -- never an
//      outlet's sentences or photos, never its name -- and checked against them as every story is
//
// The stories are the day's own (after the official news: priority 4 and 5); their reports stay
// under the outlets' day (store.ts newsDay), where the layout and the fact check find them.
import { profile } from "../profile.ts";
import { newsDay, sectionsDay, storyIdOf, type Release, type Store, type Story } from "../store.ts";
import { DEFAULT_MODEL, env, rewriteOne } from "./rewrite.ts";
import { line, OWN_WORDS, pick } from "./sections.ts";
import { aboutText, companies, companyIn } from "./companies.ts";

/** The most of the outlets' news written in one go. */
const MOST = 16;
/** Local government stories written a day, and how many of them always print (13 Dec, the developer: "add more local
 * government coverage"; the best 2 always print: build.ts). */
export const LOCAL = { perDay: 6, kept: 2 };
const LOCAL_ABOUT = "the news of Gujarat's own government and its local bodies: the state government's decisions, schemes and works; " +
  "the municipal corporations and municipalities (Ahmedabad, Surat, Vadodara, Rajkot, Gandhinagar, Bhavnagar, Jamnagar, Junagadh and the rest): " +
  "their budgets, roads, water, drainage, housing, buses, cleanliness and works; district collectors, district and taluka panchayats, " +
  "village panchayats and gram sabhas; development authorities; elections to these bodies; what they decided, built, opened, spent or announced " +
  "for the people. Never crime, police cases, accidents, deaths, fires or court fights; never party politics alone";

/** Up to `want` of the outlets' news written as the day's stories. `written`: how many; null with no AI key. */
export async function writeNews(store: Store, date: string, want: number, log: (s: string) => void,
                                opts: { companies?: boolean; local?: boolean } = {}): Promise<{ written: number; cost: number } | null> {
  const outlets = profile.news;
  if (!outlets || want <= 0) return { written: 0, cost: 0 };
  // (the companies' news chosen as such: real news of theirs -- plans, investments, plants, jobs, results, deals --
  // not share tips or what a share did in a day)
  const news = opts.companies ? { ...outlets, id: "companies", title: "વેપાર-ઉદ્યોગ",
    about: "the news of the big companies of India and Gujarat named in the items: their plans, investments, plants, jobs, results, products and deals, Gujarat's first; real news, never share tips, stock picks, price targets or what a share did in a day" }
    // (`local`: Gujarat's government and its cities', districts' and villages' bodies, every day: 13 Dec)
    : opts.local ? { ...outlets, id: "local", title: "ગુજરાત", about: LOCAL_ABOUT } : outlets;
  const key = env("OPENROUTER_API_KEY");
  if (!key) return null;
  const day = store.stories(date);
  const written = new Set(day.map((s) => s.id));
  // (each item once: one already written, or named the same news as one that was, isn't a candidate)
  const merged = new Set(day.flatMap((s) => s.mergedFrom ?? []));
  // (`companies`: the followed companies' news alone, written every day, not only on a short one: 10 Dec)
  const followed = companies(store);
  // (a company's news mostly comes in the business feeds: the 8-page paper's, read under its own day)
  const pool = opts.companies ? [...store.releases(newsDay(date)), ...store.releases(sectionsDay(date))] : store.releases(newsDay(date));
  const items = pool.filter((r) => !written.has(storyIdOf(r)) && !merged.has(r.id) && (!opts.companies || !!companyIn(aboutText(r), followed)));
  if (!items.length) { log(opts.companies ? "  the companies: no new news of theirs" : opts.local ? "  local government: no new news" : "  the news outlets: nothing new to write"); return { written: 0, cost: 0 }; }
  const candidates = items.map((r, k) => ({ id: storyIdOf(r), line: line(String(k + 1), r.office, r.headline, r.body) }));
  const have = day.map((s) => s.headline).filter(Boolean);
  // (a very short day wants more than a section page's nine: 28 Nov's pages were a third full)
  const got = await pick(store, date, news, candidates.map((c) => c.line), candidates.map((c) => c.id), key, log, have, opts.companies || opts.local ? want : Math.min(MOST, Math.max(9, want)));
  let cost = got?.cost ?? 0;
  if (!got) return { written: 0, cost };
  const picks = got.picks.slice(0, want);
  log(`  ${opts.local ? "local government" : "the news outlets"}: ${picks.length} of ${items.length} item(s) chosen`);
  const model = env("OPENROUTER_MODEL") ?? DEFAULT_MODEL;
  const stories = await Promise.all(picks.map(async (p, k): Promise<Story | null> => {
    const r = items.find((x) => storyIdOf(x) === p.id);
    if (!r) return null;
    const others = p.same.map((id) => items.find((x) => storyIdOf(x) === id)).filter((x): x is Release => !!x);
    // (the day's own date, not the outlets' day: what the story says is dated by it)
    const report: Release = { ...r, date, photos: [], ...(others.length ? { body: [r.body, ...others.map((o) => o.body)].join("\n\n") } : {}) };
    try {
      let w = await rewriteOne(report, model, key, 1, OWN_WORDS(news.title, others.length + 1));
      cost += w.cost;
      // a number not in the reports: written once more without it, else left out -- there's other news,
      // and a wrong figure is worse than none (28 Nov: "31" where the report said 29)
      if (w.story.factCheck) {
        w = await rewriteOne(report, model, key, 1, OWN_WORDS(news.title, others.length + 1) +
          `\nIMPORTANT: a first version put in numbers that are not in the reports (${w.story.factCheck.replace(/^[^:]*:\s*/, "")}). Use only numbers the reports give.`);
        cost += w.cost;
        if (w.story.factCheck) { log(`  ${r.headline.slice(0, 50)}: ${w.story.factCheck}: left out`); return null; }
      }
      // (after the official news: a story the AI ranks higher still follows theirs)
      // (a followed company's news higher: a "high" one with the official news, 10 Dec)
      const co = companyIn(aboutText(report), followed);
      return { ...w.story, date, priority: co ? (co.level === "high" ? 2 : 3) : opts.local ? (k < 2 ? 3 : 4) : k < 3 ? 4 : 5, page: null, photo: null, photos: [], caption: "",
               ...(opts.local ? { local: true } : {}),
               ...(others.length ? { mergedFrom: [r.id, ...others.map((o) => o.id)] } : {}) };
    } catch (e) {
      log(`  ${r.headline.slice(0, 50)}: couldn't be written (${e instanceof Error ? e.message : e})`);
      return null;
    }
  }));
  const done = stories.filter((s): s is Story => !!s);
  for (const s of done) store.putStory(s);
  for (const s of done) log(`  ${s.id}: ${s.headline.slice(0, 70)}`);
  return { written: done.length, cost };
}
