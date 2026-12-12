// The followed companies' logos (12 Dec, the developer: "integrate a company logo for company news when no image is
// attached"): a company story without a photo of its own prints the company's logo, small (build.ts withLogos).
// Only a logo that is free to print and certainly the company's:
//
//   1. the logo in its own Wikipedia article's info box, the article found by the company's name (its title's first
//      word the company's own, Sumul's search finds Amul's article) and described as a company
//   2. kept on Wikimedia Commons with a free licence (a logo kept on Wikipedia itself isn't free to print), its
//      credit printed under it when the licence asks
//   3. fetched 500 pixels wide and set in the middle of a white strip 600 x 200 pixels: it prints at most two
//      columns wide and about 3 cm deep (layout/module.ts leastPpi), never blown up -- a round logo (Indian Oil's)
//      as it was would print 11 cm tall
//
// Read only where Wikimedia's robots rules allow programs: the article search and the article from Wikimedia's API
// site, the licence from the logo's own page on Commons (as ingest/commons.ts). Never Wikidata's lookups, closed to
// programs. Each company looked up once and kept; one not found is asked again after a week.
//
// The editor may give a company's logo himself on the Companies screen (12 Dec): his wins over Wikipedia's, and
// prints without a credit line.
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { MEDIA_DIR } from "../config.ts";
import type { Store, Story } from "../store.ts";
import { aboutText, companies, companyIn, type Company } from "../editorial/companies.ts";
import { API, bare, get } from "./commons.ts";
import { decodeEntities, imageSize } from "./pib.ts";
import { allowed } from "./sections.ts";

export interface Logo { url: string; licence: string; author: string; own?: boolean }
interface Kept { logo: Logo | null; why: string; at: string }

const WIDE = 500;
const STRIP = { width: 600, height: 200 };
const AGAIN_DAYS = 7;
const FREE = /^(public domain|pd\b|cc0|cc[- ]by(-sa)?[- ]\d|godl)/i;
const COMPANY = /compan|corporat|conglomerat|bank|manufactur|business|brand|cooperative|co-operative|dairy|firm|airline|maker|producer|provider|insurer|retailer|refin|enterprise|group|industr|limited|ltd|operator|chain|platform|utility|public sector/i;
const plain = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const keyOf = (c: Company) => `logo1|${c.id}`;
const ownKey = (id: string) => `logo0|${id}`;

/** A company's logo: the editor's own first, else the one found and kept; null when it has none (or not yet looked for). */
export function keptLogo(store: Pick<Store, "setting">, c: Company): Logo | null {
  return store.setting<Logo | null>(ownKey(c.id), null) ?? store.setting<Kept | null>(keyOf(c), null)?.logo ?? null;
}

/** The editor's own logo for a company (a JPEG or PNG), set on the white strip like the others. */
export async function setOwnLogo(store: Store, id: string, raw: Uint8Array): Promise<Logo> {
  const size = imageSize(raw);
  if (!size) throw new Error("the logo is a JPEG or PNG");
  const bytes = await onStrip(raw, true);
  const dir = path.join(MEDIA_DIR, "logos");
  await mkdir(dir, { recursive: true });
  const out = `own-${id.replace(/[^a-z0-9-]/gi, "")}-${createHash("sha1").update(raw).digest("hex").slice(0, 8)}.png`;
  await writeFile(path.join(dir, out), bytes);
  const logo: Logo = { url: `/media/logos/${out}`, licence: "", author: "", own: true };
  store.putSetting(ownKey(id), logo);
  return logo;
}

/** The editor's own logo taken out (Wikipedia's, if found, prints again). */
export function clearOwnLogo(store: Store, id: string) { store.putSetting(ownKey(id), null); }

/** The logos of the followed companies the stories are about, looked for the first time (or again after a week). */
export async function findLogos(store: Store, stories: Pick<Story, "headline" | "deck" | "bodies">[], log: (s: string) => void): Promise<number> {
  const list = companies(store);
  const wanted = new Map<string, Company>();
  for (const s of stories) { const c = companyIn(aboutText(s), list); if (c) wanted.set(c.id, c); }
  let found = 0;
  for (const c of wanted.values()) {
    if (store.setting<Logo | null>(ownKey(c.id), null)) continue; // (the editor gave it)
    const had = store.setting<Kept | null>(keyOf(c), null);
    if (had && (had.logo || Date.now() - Date.parse(had.at) < AGAIN_DAYS * 86_400_000)) continue;
    const got = await find(c).catch((e: unknown) => ({ logo: null, why: `couldn't be looked for (${e instanceof Error ? e.message : e})` }));
    store.putSetting(keyOf(c), { ...got, at: new Date().toISOString() } satisfies Kept);
    log(got.logo ? `  ${c.name}: its logo found` : `  ${c.name}: no logo (${got.why})`);
    if (got.logo) found++;
  }
  return found;
}

async function read(url: string): Promise<Response | null> {
  if (!(await allowed(url))) throw new Error(`closed to programs: ${new URL(url).host}`);
  return get(url);
}

async function find(c: Company): Promise<{ logo: Logo | null; why: string }> {
  // 1. its Wikipedia article: the title's first word the company's own, described as a company
  const firsts = new Set([c.name, ...(c.also ?? [])].filter((n) => /[A-Za-z]/.test(n)).map((n) => bare(n).split(" ")[0]).filter(Boolean));
  const q = c.name.replace(/\s*\(.*\)/, "").replace(/ \/ .*/, "");
  const res = await read(`${API}/wikipedia/en/search/title?q=${encodeURIComponent(q)}&limit=5`);
  if (!res?.ok) return { logo: null, why: "Wikipedia couldn't be searched" };
  const pages = ((await res.json()) as { pages?: { key: string; title: string; description?: string | null }[] }).pages ?? [];
  const page = pages.find((p) => firsts.has(bare(p.title).split(" ")[0]) && COMPANY.test(p.description ?? ""));
  if (!page) return { logo: null, why: "no Wikipedia article of the company" };
  // 2. the logo in its info box, kept on Commons
  const art = await read(`${API}/wikipedia/en/page/${encodeURIComponent(page.key)}/html`);
  const html = art?.ok ? await art.text() : "";
  const cell = html.match(/<td[^>]*class="[^"]*\blogo\b[^"]*"[^>]*>([\s\S]*?)<\/td>/)?.[1];
  if (!cell) return { logo: null, why: `${page.title} shows no logo` };
  const file = cell.match(/src="[^"]*\/wikipedia\/commons\/(?:thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?"]+)/)?.[1];
  if (!file) return { logo: null, why: "its logo isn't free to print" };
  const name = decodeURIComponent(file);
  if (!/\.(svg|png|jpe?g)$/i.test(name)) return { logo: null, why: "its logo isn't a picture file" };
  const filePage = await read(`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name.replace(/ /g, "_"))}`);
  const fh = filePage?.ok ? await filePage.text() : "";
  const licence = plain(fh.match(/licensetpl(?:&#95;|_)short"[^>]*>([^<]*)/)?.[1] ?? "");
  if (!FREE.test(licence)) return { logo: null, why: `its logo's licence (${licence || "none given"}) doesn't let us print it` };
  const cellOf = (id: string) => plain(fh.match(new RegExp(`fileinfotpl(?:&#95;|_)${id}"[^>]*>[\\s\\S]*?</td>\\s*<td[^>]*>([\\s\\S]*?)</td>`))?.[1] ?? "");
  const author = /^(public domain|pd\b|cc0|godl)/i.test(licence) ? "" : cellOf("aut").slice(0, 60);
  // 3. fetched 500 pixels wide (a drawing's as a picture), never more
  // (its address without the tracking Commons adds after a "?")
  const original = fh.match(/href="(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/[^"?]+)/)?.[1];
  if (!original) return { logo: null, why: "its logo's file couldn't be found" };
  const thumb = original.replace(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/([0-9a-f]\/[0-9a-f]{2})\/([^?]+)$/,
    (_m, base, dirs, f) => `${base}/thumb/${dirs}/${f}/${WIDE}px-${f}${/\.svg$/i.test(f) ? ".png" : ""}`);
  let img = await read(thumb);
  // (a picture narrower than 500 pixels has no wider thumbnail: the picture itself)
  if (!img?.ok && !/\.svg$/i.test(name)) img = await read(original);
  if (!img?.ok) return { logo: null, why: "its logo couldn't be fetched" };
  const raw = new Uint8Array(await img.arrayBuffer());
  const size = imageSize(raw);
  if (!size || size.width < 200) return { logo: null, why: "its logo is too small to print" };
  const bytes = await onStrip(raw);
  const dir = path.join(MEDIA_DIR, "logos");
  await mkdir(dir, { recursive: true });
  const out = `${c.id.replace(/[^a-z0-9-]/gi, "")}-${createHash("sha1").update(name).digest("hex").slice(0, 8)}.png`;
  await writeFile(path.join(dir, out), bytes);
  return { logo: { url: `/media/logos/${out}`, licence, author }, why: "" };
}

/** The logo in the middle of a white strip 600 x 200 pixels (the engine's own browser draws it: browser.ts). */
async function onStrip(logo: Uint8Array, fill = false): Promise<Uint8Array> {
  const { acquireBrowser, releaseBrowser } = await import("../browser.ts");
  const browser = await acquireBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: STRIP.width, height: STRIP.height }, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      const type = logo[0] === 0x89 ? "image/png" : "image/jpeg";
      await page.setContent(`<body style="margin:0;background:#fff"><div style="width:${STRIP.width}px;height:${STRIP.height}px;display:flex;align-items:center;justify-content:center">` +
        `<img src="data:${type};base64,${Buffer.from(logo).toString("base64")}" style="${fill
          // (the editor's: as big as fits, whatever size he gave)
          ? `width:${STRIP.width * 0.9}px;height:${STRIP.height * 0.85}px;object-fit:contain`
          : `max-width:${STRIP.width * 0.9}px;max-height:${STRIP.height * 0.85}px`}"></div></body>`);
      await page.locator("img").evaluate((i: HTMLImageElement) => i.decode());
      return new Uint8Array(await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: STRIP.width, height: STRIP.height } }));
    } finally { await context.close(); }
  } finally { releaseBrowser(); }
}

