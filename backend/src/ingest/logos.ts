// The followed companies' logos (12 Dec, the developer: "integrate a company logo for company news when no image is
// attached"): a company story without a photo of its own prints the company's logo, small (build.ts withLogos).
// Only a logo that is free to print and certainly the company's:
//
//   1. the logo in its own Wikipedia article's info box, the article found by the company's name (its title's first
//      word the company's own, Sumul's search finds Amul's article) and described as a company
//   2. kept on Wikimedia Commons with a free licence (a logo kept on Wikipedia itself isn't free to print), its
//      credit printed under it when the licence asks
//   3. fetched 500 pixels wide and set on a white strip 600 pixels wide cut close round it (14 Dec), 120 to 240 deep: it prints at most two
//      columns wide and about 3 cm deep (layout/module.ts leastPpi), never blown up -- a round logo (Indian Oil's)
//      as it was would print 11 cm tall
//
// Read only where Wikimedia's robots rules allow programs: the article search and the article from Wikimedia's API
// site, the licence from the logo's own page on Commons (as ingest/commons.ts). Never Wikidata's lookups, closed to
// programs. Each company looked up once and kept; one not found is asked again after a week.
//
// The editor may give a company's logo himself on the Companies screen (12 Dec): his wins over Wikipedia's, and
// prints without a credit line.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { MEDIA_DIR } from "../config.ts";
import type { Store, Story } from "../store.ts";
import { aboutText, companies, companyIn, type Company } from "../editorial/companies.ts";
import { API, bare, get } from "./commons.ts";
import { decodeEntities, imageSize } from "./pib.ts";
import { allowed } from "./sections.ts";

export interface Logo { url: string; licence: string; author: string; own?: boolean; tight?: boolean }
interface Kept { logo: Logo | null; why: string; at: string }

const WIDE = 500;
const STRIP = { width: 600, least: 120, most: 240, pad: 10 };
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
  const bytes = await onStrip(raw);
  const dir = path.join(MEDIA_DIR, "logos");
  await mkdir(dir, { recursive: true });
  const out = `own-${id.replace(/[^a-z0-9-]/gi, "")}-${createHash("sha1").update(raw).digest("hex").slice(0, 8)}.png`;
  await writeFile(path.join(dir, out), bytes);
  const logo: Logo = { url: `/media/logos/${out}`, licence: "", author: "", own: true, tight: true };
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
    const own = store.setting<Logo | null>(ownKey(c.id), null);
    if (own) { // (the editor gave it)
      if (!own.tight) { const t = await tighten(own).catch(() => null); if (t) store.putSetting(ownKey(c.id), t); }
      continue;
    }
    const had = store.setting<Kept | null>(keyOf(c), null);
    if (had?.logo && !had.logo.tight) { const t = await tighten(had.logo).catch(() => null); if (t) store.putSetting(keyOf(c), { ...had, logo: t }); continue; }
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
  return { logo: { url: `/media/logos/${out}`, licence, author, tight: true }, why: "" };
}

/** The logo on a white strip 600 pixels wide, cut close round it (14 Dec, the developer: "a lot of space between logo
 *  and text"): the white or clear margins of its own picture taken off, then set full width with a thin margin, the
 *  strip as deep as the logo needs, 120 to 240 pixels (a round or tall logo narrower in the middle, never printed
 *  tall). The engine's own browser draws it (browser.ts). */
async function onStrip(logo: Uint8Array): Promise<Uint8Array> {
  const { acquireBrowser, releaseBrowser } = await import("../browser.ts");
  const browser = await acquireBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: STRIP.width, height: STRIP.most }, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      const type = logo[0] === 0x89 ? "image/png" : "image/jpeg";
      await page.setContent(`<body style="margin:0;background:#fff"><img src="data:${type};base64,${Buffer.from(logo).toString("base64")}"></body>`);
      const url = await page.locator("img").evaluate(async (img: HTMLImageElement, k) => {
        await img.decode();
        const w = img.naturalWidth, h = img.naturalHeight;
        const src = document.createElement("canvas");
        src.width = w; src.height = h;
        const g = src.getContext("2d")!;
        g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, w, h).data;
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; }
        const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
        let scale = (k.width - 2 * k.pad) / cw;
        if (ch * scale + 2 * k.pad > k.most) scale = (k.most - 2 * k.pad) / ch;
        const H = Math.round(Math.min(k.most, Math.max(k.least, ch * scale + 2 * k.pad)));
        const out = document.createElement("canvas");
        out.width = k.width; out.height = H;
        const o = out.getContext("2d")!;
        o.fillStyle = "#fff"; o.fillRect(0, 0, k.width, H);
        o.imageSmoothingQuality = "high";
        o.drawImage(src, x0, y0, cw, ch, (k.width - cw * scale) / 2, (H - ch * scale) / 2, cw * scale, ch * scale);
        return out.toDataURL("image/png");
      }, STRIP);
      return new Uint8Array(Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
    } finally { await context.close(); }
  } finally { releaseBrowser(); }
}

/** A logo drawn before 14 Dec (on the old roomy strip) cut close again from its own file; true when redrawn. */
async function tighten(logo: Logo): Promise<Logo | null> {
  const file = path.join(MEDIA_DIR, "logos", path.basename(logo.url));
  const raw = await readFile(file).catch(() => null);
  if (!raw) return null;
  const out = path.basename(file).replace(/\.png$/, "-t.png");
  await writeFile(path.join(MEDIA_DIR, "logos", out), await onStrip(new Uint8Array(raw)));
  return { ...logo, url: `/media/logos/${out}`, tight: true };
}

