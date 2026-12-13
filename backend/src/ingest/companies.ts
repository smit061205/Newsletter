// The followed companies' own news (editorial/companies.ts; 10 Dec, the developer: "also their own sites"):
// each company's news page, where the editor or the list gives one and its robots rules allow programs,
// read as the outlets' feeds are (ingest/sections.ts: one request at a time to a site, never around a
// refusal). A page that is a feed gives the day's items; a plain page gives its new links: the first time
// a page is read its links are only noted (old news isn't the day's), then each new one is read as a report.
// The reports go under the outlets' day (store.ts newsDay), for the paper's own story to be written from
// them (editorial/news.ts), never their sentences or photos.
import { companies } from "../editorial/companies.ts";
import { newsDay, type Release, type Store } from "../store.ts";
import { allowed, articleText, get, idOf, parseFeed, windowOf } from "./sections.ts";

/** Company reports' ids: apart from every other source's. */
const COMPANY_BASE = 7_000_000_000;
/** The most new reports read from one company's page in a day. */
const PER_COMPANY = 3;
const MIN_WORDS = 80;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** How old a company's own report may be, in days, to be the day's news. */
const FRESH_DAYS = 3;
const MONTH = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The day a report says it was published (13 Dec: ITC's press page showed a years-old release among new links, and it
 * printed as the day's news): the page's own published date (its meta tags, its data, a <time>), else the first date
 * written near the top of its text; null when it gives none. */
export function reportDate(html: string, paras: string[]): string | null {
  const iso = (y: number, m: number, d: number) => (y > 1990 && m >= 1 && m <= 12 && d >= 1 && d <= 31
    ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
  const meta = html.match(/(?:article:published_time|datePublished|publish(?:ed)?[_-]?date|dc\.date)["'][^>]*?content=["'](\d{4})-(\d{2})-(\d{2})/i)
    ?? html.match(/content=["'](\d{4})-(\d{2})-(\d{2})[^"']*["'][^>]*(?:article:published_time|datePublished)/i)
    ?? html.match(/"datePublished"\s*:\s*"(\d{4})-(\d{2})-(\d{2})/)
    ?? html.match(/<time[^>]*datetime=["'](\d{4})-(\d{2})-(\d{2})/i);
  if (meta) return iso(+meta[1], +meta[2], +meta[3]);
  // (else a date the page marks as one -- ITC's <div class="date-comp story-date">2026-08-31 -- else the top of its text)
  const marked = [...html.matchAll(/class=["'][^"']*\b(?:[a-z]+-)?date\b[^"']*["'][^>]*>\s*([^<]{6,40})</gi)].map((m) => m[1]).join(" | ");
  return firstDate(marked) ?? firstDate(paras.join(" ").slice(0, 800));
}

function firstDate(top: string): string | null {
  const iso = (y: number, m: number, d: number) => (y > 1990 && m >= 1 && m <= 12 && d >= 1 && d <= 31
    ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null);
  const mon = (s: string) => MONTH.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  const found: { at: number; day: string | null }[] = [];
  for (const m of top.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?[\s,-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s,-]+(\d{4})\b/gi)) found.push({ at: m.index!, day: iso(+m[3], mon(m[2]), +m[1]) });
  for (const m of top.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi)) found.push({ at: m.index!, day: iso(+m[3], mon(m[1]), +m[2]) });
  for (const m of top.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) found.push({ at: m.index!, day: iso(+m[1], +m[2], +m[3]) });
  // (India writes the day first)
  for (const m of top.matchAll(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/g)) found.push({ at: m.index!, day: iso(+m[3], +m[2], +m[1]) });
  return found.filter((f) => f.day).sort((a, b) => a.at - b.at)[0]?.day ?? null;
}

/** A page's links that look like news: on its own site, a title of a few words. */
function newsLinks(html: string, base: string): { link: string; title: string }[] {
  const host = new URL(base).host;
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url: URL;
    try { url = new URL(m[1], base); } catch { continue; }
    if (url.host !== host || !/^https?:$/.test(url.protocol) || url.pathname.length < 8) continue;
    const title = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (title.split(" ").length < 5 || title.length > 200) continue;
    if (!out.has(url.href)) out.set(url.href, title);
  }
  return [...out].map(([link, title]) => ({ link, title }));
}

/** The day's new reports from the followed companies' own pages. */
export async function ingestCompanies(store: Store, date: string, log: (s: string) => void): Promise<{ read: number; refused: string[] }> {
  const list = companies(store).filter((c) => c.site);
  if (!list.length) return { read: 0, refused: [] };
  const day = newsDay(date);
  const have = new Set(store.releases(day).map((r) => r.url));
  const { from, to } = windowOf(date);
  const refused: string[] = [];
  let read = 0;
  const one = async (c: (typeof list)[number]) => {
    const site = c.site!;
    if (!(await allowed(site))) { refused.push(c.name); return; }
    const got = await get(site);
    if (!got || got.status !== 200) { if (got && [401, 403, 451].includes(got.status)) refused.push(c.name); return; }
    const feed = parseFeed(got.text);
    let fresh: { link: string; title: string }[];
    if (feed.length) fresh = feed.filter((i) => !i.at || (i.at >= from && i.at < to)).map((i) => ({ link: i.link, title: i.title }));
    else {
      // (a plain page: its links noted the first time, the new ones read after)
      const key = `companySeen|${c.id}`;
      const seen = new Set(store.setting<string[]>(key, []));
      const links = newsLinks(got.text, site);
      fresh = seen.size ? links.filter((l) => !seen.has(l.link)) : [];
      store.putSetting(key, [...new Set([...seen, ...links.map((l) => l.link)])].slice(-400));
    }
    let taken = 0;
    for (const it of fresh.filter((i) => !have.has(i.link))) {
      if (taken >= PER_COMPANY) break;
      if (!(await allowed(it.link))) continue;
      const page = await get(it.link);
      if (!page || page.status !== 200) continue;
      const paras = articleText(page.text);
      if (words(paras.join(" ")) < MIN_WORDS) continue;
      // (only the last few days' news: a report without a date, or an old one, isn't the day's -- a wrong date is worse than none)
      const said = reportDate(page.text, paras);
      if (!said || said > date || Date.parse(`${date}T00:00:00Z`) - Date.parse(`${said}T00:00:00Z`) > FRESH_DAYS * 86_400_000) continue;
      const body = paras.join("\n\n");
      const release: Release = { id: idOf(it.link, COMPANY_BASE), date: day, url: it.link, office: c.name, headline: it.title, subhead: "",
                                 body, photos: [], fetchedAt: new Date().toISOString(), source: "news",
                                 lang: /[઀-૿]/.test(body.slice(0, 400)) ? "gu" : "en", section: "news" };
      store.putRelease(release);
      have.add(it.link);
      taken++; read++;
    }
  };
  // (the companies side by side; each site's requests one at a time, at its own pace)
  await Promise.all(list.map((c) => one(c).catch(() => {})));
  log(`the companies' own news pages: ${read} new report(s)${refused.length ? `; refused us: ${refused.join(", ")}` : ""}`);
  return { read, refused };
}
