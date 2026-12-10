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
