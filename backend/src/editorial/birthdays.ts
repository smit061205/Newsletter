// The MLAs' birthdays (the developer, 7 Dec). The Gujarat MLAs' list (a CSV the editor brings into
// the newsroom: name, birth date, party, seat, e-mail and phone) is kept in the paper's database, never
// in the public repository. On an MLA's birthday (the date the paper carries) the day's paper prints a
// small card on page 3: their photo, name and seat and the paper's wishes; a copy carries it when its
// batch says so. The newsroom has a mail ready for each of them, which the editor sends from his own mail.
//
// Photos: the MLA's own Wikipedia photo, found as the 8-page paper's file photos are (ingest/commons.ts:
// free on Commons, big enough, looked at by an AI), only from the article that names their seat and
// Gujarat; else one the editor adds. A card without either prints without a photo.
//
// A birth date many of the list share isn't taken as a birthday: 1 June is 36 of 178 MLAs' (a stand-in
// date in school records), and the developer said to skip it.
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Element, TextElement } from "@ck/shared/contract";
import { MEDIA_DIR } from "../config.ts";
import { API, bare, creditOf, filePhoto, get } from "../ingest/commons.ts";
import { stackLines } from "../layout/compose.ts";
import type { Measurer } from "../layout/measure.ts";
import { fitLines, spanWidth } from "../layout/module.ts";
import { BODY, CAPTION, HEADLINE, PT } from "../layout/typography.ts";
import { profile } from "../profile.ts";
import type { Ad, Store } from "../store.ts";
import { env, openRouter } from "./rewrite.ts";

export interface Mla {
  /** the Assembly's profile number */
  id: string;
  /** as the list gives it, "શ્રી" and all */
  name: string;
  father?: string;
  /** YYYY-MM-DD */
  born?: string;
  place?: string; party?: string; seat?: string; mobile?: string; email?: string; degree?: string;
  photo?: { url: string; credit?: string; from: "wikipedia" | "editor" };
  /** the day Wikipedia was looked at and had no photo of them */
  noPhoto?: string;
}

const KEY = "mlas";
/** More of the list than this sharing a birth date: a stand-in date, not a birthday. */
const CROWDED = 10;
/** How long a Wikipedia search that found nothing stands before it's tried again (days). */
const RETRY_DAYS = 30;

export const mlaList = (store: Store): Mla[] => store.setting<{ at: string; mlas: Mla[] } | null>(KEY, null)?.mlas ?? [];
const saveList = (store: Store, mlas: Mla[]) => store.putSetting(KEY, { at: new Date().toISOString(), mlas });
/** One MLA changed (read afresh first: another change may have come in meanwhile). */
function saveOne(store: Store, mla: Mla) {
  saveList(store, mlaList(store).map((x) => (x.id === mla.id ? mla : x)));
}

// ---- the list

/** A CSV's rows: quoted fields with commas and line breaks in them, "" for a quote. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

// (the list's own headings, in Gujarati, or English ones; "પક્ષનું નામ" and "મતવિસ્તારનું નામ" hold
// "નામ" too, so the name is matched last)
const COLUMNS: [keyof Mla, RegExp][] = [
  ["id", /પ્રોફાઇલ|profile|^\s*(id|no\.?|sr\.?\s*no\.?)\s*$/i],
  ["father", /પિતા|father/i],
  ["party", /પક્ષ|party/i],
  ["seat", /મતવિસ્તાર|constituency|seat/i],
  ["born", /જન્મ\s*તારીખ|birth\s*date|date\s*of\s*birth|dob|born/i],
  ["place", /જન્મ\s*સ્થળ|birth\s*place|place\s*of\s*birth/i],
  ["mobile", /મોબાઇલ|મોબાઈલ|mobile|phone/i],
  ["email", /ઈમેલ|ઇમેલ|ઈ-મેલ|e-?mail/i],
  ["degree", /પદવી|degree|education|qualification/i],
  ["name", /નામ|name/i],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A birth date as the list writes it ("01 Jun 1952", "01/06/1952", "1952-06-01"), as YYYY-MM-DD. */
export function isoDate(raw: string): string | undefined {
  const s = raw.replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0ae6)).trim();
  let y = 0, mo = 0, d = 0;
  let m = s.match(/^(\d{1,2})[\s.-]+([A-Za-z]{3})[A-Za-z]*[\s.,-]+(\d{4})$/);
  if (m) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
  else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else return undefined;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (!mo || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 1900) return undefined;
  return date.toISOString().slice(0, 10);
}

/** The list brought in (a CSV's text): every MLA in it, keeping the photos of those already here. */
export function importMlas(store: Store, csv: string): { count: number; noDate: number } {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new Error("the list has no rows");
  const head = rows[0];
  const at = new Map<keyof Mla, number>();
  for (const [key, re] of COLUMNS) {
    const i = head.findIndex((h, k) => re.test(h) && ![...at.values()].includes(k));
    if (i >= 0) at.set(key, i);
  }
  if (!at.has("name") || !at.has("born")) throw new Error("the list needs a name column and a birth date column");
  const had = mlaList(store);
  const mlas: Mla[] = [];
  for (const [k, r] of rows.slice(1).entries()) {
    const cell = (key: keyof Mla) => (at.has(key) ? (r[at.get(key)!] ?? "").replace(/\s+/g, " ").trim() : "");
    const name = cell("name");
    if (!name) continue;
    const id = cell("id") || String(k + 1);
    const old = had.find((x) => x.id === id && bare(x.name) === bare(name)) ?? had.find((x) => x.name === name);
    const born = isoDate(cell("born"));
    const mla: Mla = { id, name, ...(born ? { born } : {}) };
    for (const key of ["father", "place", "party", "seat", "mobile", "email", "degree"] as const) {
      const v = cell(key);
      if (v) mla[key] = v;
    }
    if (old?.photo) mla.photo = old.photo;
    if (old?.noPhoto) mla.noPhoto = old.noPhoto;
    mlas.push(mla);
  }
  saveList(store, mlas);
  return { count: mlas.length, noDate: mlas.filter((x) => !x.born).length };
}

// ---- birthdays

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
/** The day of the year a birth date falls on in `year` (29 February: the 28th, in a year without one). */
const dayIn = (born: string, year: number) => (born.slice(5) === "02-29" && !isLeap(year) ? "02-28" : born.slice(5));

/** The MLAs whose birthday is `iso` (a stand-in date many share left out). */
export function birthdaysOn(store: Store, iso: string): Mla[] {
  const all = mlaList(store).filter((x) => x.born);
  const share = new Map<string, number>();
  for (const x of all) share.set(x.born!.slice(5), (share.get(x.born!.slice(5)) ?? 0) + 1);
  const year = +iso.slice(0, 4);
  return all.filter((x) => dayIn(x.born!, year) === iso.slice(5) && (share.get(x.born!.slice(5)) ?? 0) <= CROWDED);
}

/** The birthdays from `from` for `days` days, each with the day and the age they turn. */
export function upcoming(store: Store, from: string, days: number): { date: string; age: number; mla: Mla }[] {
  const out: { date: string; age: number; mla: Mla }[] = [];
  const d = new Date(`${from}T12:00:00Z`);
  for (let i = 0; i < days; i++) {
    const iso = d.toISOString().slice(0, 10);
    for (const mla of birthdaysOn(store, iso)) out.push({ date: iso, age: +iso.slice(0, 4) - +mla.born!.slice(0, 4), mla });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

// ---- photos

/** An MLA's photo the editor added (an image file's bytes). */
export async function setPhoto(store: Store, id: string, bytes: Uint8Array): Promise<Mla> {
  const mla = mlaList(store).find((x) => x.id === id);
  if (!mla) throw new Error("no such MLA");
  const ext = bytes[0] === 0x89 ? "png" : "jpg";
  const dir = path.join(MEDIA_DIR, "mla");
  await mkdir(dir, { recursive: true });
  // (a new name each time: the newsroom shows the new one, not the one it has kept)
  const file = `${id.replace(/[^0-9A-Za-z-]/g, "")}-${Date.now().toString(36)}.${ext}`;
  await writeFile(path.join(dir, file), bytes);
  const out: Mla = { ...mla, photo: { url: `/media/mla/${file}`, from: "editor" } };
  delete out.noPhoto;
  saveOne(store, out);
  return out;
}

/** An MLA's photo taken out (the editor's, or one from Wikipedia that's wrong): Wikipedia isn't asked again. */
export function clearPhoto(store: Store, id: string): Mla {
  const mla = mlaList(store).find((x) => x.id === id);
  if (!mla) throw new Error("no such MLA");
  const { photo: _, ...rest } = mla;
  const out: Mla = { ...rest, noPhoto: "9999-12-31" };
  saveOne(store, out);
  return out;
}

/** Looked for on Wikipedia: their own article's photo, as a file photo is found (ingest/commons.ts). */
export async function findPhoto(store: Store, id: string, today: string, log: (s: string) => void, again = false): Promise<Mla | null> {
  const mla = mlaList(store).find((x) => x.id === id);
  if (!mla) return null;
  if (mla.photo || (!again && mla.noPhoto && daysBetween(mla.noPhoto, today) < RETRY_DAYS)) return mla;
  const who = await inEnglish(store, mla);
  if (!who) { log(`    ${mla.name}: no name in English to look for (no AI key?)`); return mla; }
  for (const name of who.names) {
    const title = await articleOf(name, who.seats);
    if (!title) continue;
    const got = await filePhoto(store, today, { name: title, is: "Indian politician" }, `Happy birthday, ${title}, MLA`, log);
    if (!got) continue;
    const dir = path.join(MEDIA_DIR, "mla");
    await mkdir(dir, { recursive: true });
    const file = `${mla.id.replace(/[^0-9A-Za-z-]/g, "")}-wiki${path.extname(got.url) || ".jpg"}`;
    // (kept with the MLAs' photos: a day's own photos are cleared after a while, tidy.ts)
    await copyFile(path.join(MEDIA_DIR, got.url.replace(/^\/media\//, "")), path.join(dir, file));
    const out: Mla = { ...mla, photo: { url: `/media/mla/${file}`, credit: await creditOf(store, got), from: "wikipedia" } };
    delete out.noPhoto;
    saveOne(store, out);
    log(`    ${mla.name}: a photo from Wikipedia (${title})`);
    return out;
  }
  const out: Mla = { ...mla, noPhoto: today };
  saveOne(store, out);
  log(`    ${mla.name}: no photo on Wikipedia`);
  return out;
}

const daysBetween = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000;

/** The MLA's name as English Wikipedia would title their article, and their seat in English (a few spellings), asked once. */
async function inEnglish(store: Store, mla: Mla): Promise<{ names: string[]; seats: string[] } | null> {
  const key = `mla-en|${mla.id}|${mla.name}`;
  const had = store.fitted(key);
  if (had) return JSON.parse(had.body) as { names: string[]; seats: string[] };
  const k = env("OPENROUTER_API_KEY");
  if (!k) return null;
  try {
    const res = await openRouter({
      method: "POST",
      headers: { authorization: `Bearer ${k}`, "content-type": "application/json", "x-title": "Capital Kranti backend" },
      body: JSON.stringify({
        model: profile.editorial.translateModel, temperature: 0,
        messages: [{ role: "user", content: `A member of the Gujarat Legislative Assembly (India). Name: ${mla.name}. Constituency: ${mla.seat ?? "?"}. ` +
          `Party: ${mla.party ?? "?"}.\nGive their name as the title of their English Wikipedia article would most likely be: usually the first name and ` +
          `the surname, with no honorific (no Shri, Smt., Dr., Mahant); up to three likely spellings, the likeliest first. And the constituency's name ` +
          `in English, up to three spellings. Answer with JSON alone: {"names": [...], "seats": [...]}` }],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    const text = data.choices[0].message.content.replace(/```(json)?/g, "").trim();
    const got = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { names?: unknown; seats?: unknown };
    const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[A-Za-z .'-]{3,60}$/.test(x.trim())).map((x) => x.trim()).slice(0, 3) : []);
    const out = { names: list(got.names), seats: list(got.seats) };
    if (!out.names.length || !out.seats.length) return null;
    store.putFitted(key, { body: JSON.stringify(out), model: profile.editorial.translateModel });
    return out;
  } catch {
    return null;
  }
}

/** Their English Wikipedia article: titled by the name, and naming their seat and Gujarat (two people of one name
 * told apart by where they stand); null if none does. Read from Wikimedia's API site, where its robots rules allow programs. */
async function articleOf(name: string, seats: string[]): Promise<string | null> {
  const res = await get(`${API}/wikipedia/en/search/title?q=${encodeURIComponent(name)}&limit=10`);
  if (!res?.ok) return null;
  const pages = ((await res.json()) as { pages?: { title: string; key: string }[] }).pages ?? [];
  for (const p of pages.filter((x) => bare(x.title) === bare(name))) {
    const page = await get(`${API}/wikipedia/en/page/${encodeURIComponent(p.key)}`);
    const source = page?.ok ? ((await page.json()) as { source?: string }).source ?? "" : "";
    const low = source.toLowerCase();
    if (/gujarat/.test(low) && seats.some((s) => low.includes(s.toLowerCase()))) return p.title;
  }
  return null;
}

// ---- the card

/** The paper's name in its own script ("કેપિટલ ક્રાંતિ (Capital Kranti), Gandhinagar daily": the first part). */
const paperName = () => profile.name.split(/\s*[(,]/)[0].trim();

const SOFT = "#fff4dc", DEEP = "#a8324a", EDGE = "#b07f1c", BLANK = "#f6e4bd", FIGURE = "#e3c88f";

/** The day's birthdays with their photos, looked for first where none has been (`printed`: the date the paper carries). */
export async function celebrated(store: Store, printed: string, log: (s: string) => void): Promise<Mla[]> {
  if (profile.language.lang !== "gu") return [];
  const today = new Date().toISOString().slice(0, 10);
  for (const x of birthdaysOn(store, printed)) if (!x.photo) await findPhoto(store, x.id, today, log).catch(() => null);
  return birthdaysOn(store, printed);
}

/** The day's birthday card as a box the layout keeps on `page` and lays the stories round (like an ad); null
 * on a day with none. `given`: the MLAs (a copy's, worked out by the batch), else the day's, from the list. */
export async function birthdayCard(store: Store, printed: string, page: number, m: Measurer, log: (s: string) => void, given?: Mla[]): Promise<Ad | null> {
  if (profile.language.lang !== "gu") return null;
  const mlas = (given ?? await celebrated(store, printed, log)).slice(0, 4);
  if (!mlas.length) return null;
  log(`  birthday card on page ${page}: ${mlas.map((x) => x.name).join(", ")}`);
  const id = `bday-${printed}`, aid = `ad-${id}`;
  const n = mlas.length;
  const cols = n === 1 ? 2 : n === 2 ? 3 : 4;
  const W = spanWidth(cols), pad = 8 * PT, inner = W - 2 * pad;
  const els: Element[] = [];
  const centred = (st: { elements: TextElement[] }, extra: Partial<TextElement> = {}) =>
    st.elements.map((e) => ({ ...e, align: "center" as const, ...extra }));
  const set = async (text: string, idp: string, x: number, y: number, w: number, font: string, size: number, min: number, lines: number, extra: Partial<TextElement> = {}) => {
    const got = await fitLines(m, text, w, font, size, min, lines);
    const st = await stackLines(m, got.lines, `${id}-${idp}`, aid, x, y, w, font, got.size, got.size * 1.2);
    els.push(...centred(st, extra));
    return st.bottom;
  };
  // the title on a ribbon across the card, white on the deeper colour
  let y = pad;
  const rh = 30 * PT;
  els.push({ id: `${id}-ribbon`, kind: "rect", articleId: aid, x: pad, y, width: inner, height: rh, fill: DEEP, radius: rh * 0.3 });
  const tw = inner * 0.9, ts = Math.min(rh * 0.6, 22 * PT);
  const title = await fitLines(m, "જન્મદિવસની હાર્દિક શુભેચ્છા", tw, HEADLINE.font, ts, rh * 0.38, 1);
  const tst = await stackLines(m, title.lines, `${id}-title`, aid, pad + (inner - tw) / 2, y + (rh - title.size * 1.15) / 2, tw, HEADLINE.font, title.size, title.size * 1.2);
  els.push(...centred(tst, { color: "#ffffff", thicken: 0.4 * PT }));
  y += rh + 7 * PT;
  const seatLine = (x: typeof mlas[number]) => (x.seat ? `ધારાસભ્ય, ${x.seat}` : "ધારાસભ્ય");
  const photoOf = (x: typeof mlas[number], px: number, py: number, pw: number) => {
    const ph = pw * 1.2;
    if (x.photo) els.push({ id: `${id}-photo-${x.id}`, kind: "image", articleId: aid, x: px, y: py, width: pw, height: ph, url: x.photo.url, fit: "cover" });
    else {
      // (beside others' photos, one with none: the usual figure of a person in its place, in the card's
      // own colours, so the card stays even; its shoulders' lower edge covered by the card's colour)
      const head = pw * 0.36, body = pw * 0.74, bh = ph * 0.34;
      els.push({ id: `${id}-blank-${x.id}`, kind: "rect", articleId: aid, x: px, y: py, width: pw, height: ph, fill: BLANK });
      els.push({ id: `${id}-head-${x.id}`, kind: "rect", articleId: aid, x: px + (pw - head) / 2, y: py + ph - bh - head * 1.08, width: head, height: head, fill: FIGURE, radius: head / 2 });
      els.push({ id: `${id}-body-${x.id}`, kind: "rect", articleId: aid, x: px + (pw - body) / 2, y: py + ph - bh, width: body, height: bh * 2, fill: FIGURE, radius: body * 0.42 });
      els.push({ id: `${id}-hide-${x.id}`, kind: "rect", articleId: aid, x: px + (pw - body) / 2 - 1, y: py + ph, width: body + 2, height: bh + 1, fill: SOFT });
    }
    els.push({ id: `${id}-frame-${x.id}`, kind: "rect", articleId: aid, x: px, y: py, width: pw, height: ph, stroke: EDGE, strokeWidth: 0.8 * PT });
    return py + ph;
  };
  const credit = async (x: typeof mlas[number], px: number, py: number, pw: number) =>
    (x.photo?.credit ? set(`ફોટો: ${x.photo.credit}`, `cr-${x.id}`, px, py + 2 * PT, pw, CAPTION.font, 6.5 * PT, 5 * PT, 2) : py);
  const message = n === 1
    ? `${paperName()} પરિવાર તરફથી ${mlas[0].name}ને જન્મદિવસની હાર્દિક શુભેચ્છાઓ. આપ દીર્ઘાયુ બનો, સ્વસ્થ રહો અને જનસેવામાં સદાય અગ્રેસર રહો.`
    : `આજે જન્મદિવસ ઊજવી રહેલા ધારાસભ્યશ્રીઓને ${paperName()} પરિવાર તરફથી હાર્દિક શુભેચ્છાઓ. આપ સૌ દીર્ઘાયુ બનો, સ્વસ્થ રહો અને જનસેવામાં સદાય અગ્રેસર રહો.`;
  const msgSize = Math.max(BODY.size * 1.15, 11 * PT);
  if (n === 1) {
    // one: the photo at the left, the name, seat and wishes beside it
    const x = mlas[0];
    const pw = x.photo ? inner * 0.44 : 0, gap = x.photo ? 7 * PT : 0;
    const tx = pad + pw + gap, tw2 = inner - pw - gap;
    let left = y;
    if (x.photo) left = await credit(x, pad, photoOf(x, pad, y, pw), pw);
    let right = await set(x.name, "name", tx, y, tw2, HEADLINE.font, 19 * PT, 13 * PT, 3);
    right = await set(seatLine(x), "seat", tx, right + 5 * PT, tw2, BODY.font, 12 * PT, 9 * PT, 2, { color: DEEP });
    right = await set(message, "msg", tx, right + 7 * PT, tw2, BODY.font, msgSize, BODY.size, 7);
    y = Math.max(left, right);
  } else {
    // several: their photos side by side, each name and seat under it, the wishes under them all
    // (photos about 4.4 cm wide, a little card; with none of them a photo, their names alone)
    const gap = 7 * PT, cw = (inner - (n - 1) * gap) / n, pw = Math.min(cw, 125 * PT);
    const anyPhoto = mlas.some((x) => x.photo);
    // (the photos and their credits first, then every name from one line, level)
    let row = y;
    if (anyPhoto) for (const [k, x] of mlas.entries()) {
      const cx = pad + k * (cw + gap);
      row = Math.max(row, await credit(x, cx, photoOf(x, cx + (cw - pw) / 2, y, pw), cw));
    }
    let bottom = row;
    for (const [k, x] of mlas.entries()) {
      const cx = pad + k * (cw + gap);
      let cy = await set(x.name, `name-${x.id}`, cx, row + 5 * PT, cw, HEADLINE.font, 15 * PT, 10 * PT, 3);
      cy = await set(seatLine(x), `seat-${x.id}`, cx, cy + 3 * PT, cw, BODY.font, 11 * PT, 8 * PT, 2, { color: DEEP });
      bottom = Math.max(bottom, cy);
    }
    y = await set(message, "msg", pad, bottom + 8 * PT, inner, BODY.font, msgSize, BODY.size, 4);
  }
  const H = y + pad;
  els.unshift({ id: `${id}-card`, kind: "rect", articleId: aid, x: 0, y: 0, width: W, height: H, fill: SOFT, stroke: EDGE, strokeWidth: 1.5 * PT, radius: 6 * PT });
  return { id, date: printed, page, x: 0, y: 0, width: W, height: H, url: "", pinned: false, elements: els };
}

// ---- the mail

/** A mail to the MLA on their birthday, ready for the editor to send from his own mail. */
export function birthdayMail(mla: Mla): { to: string; subject: string; body: string } {
  const paper = paperName();
  const seat = mla.seat ? `${mla.seat} મતવિસ્તારના ` : "";
  return {
    to: (mla.email ?? "").split(/[\s,;]+/)[0] ?? "",
    subject: `જન્મદિવસની હાર્દિક શુભેચ્છાઓ - ${paper}`,
    body: [
      `આદરણીય ${mla.name},`,
      `${seat}ધારાસભ્યશ્રી`,
      "",
      "સાદર નમસ્કાર.",
      "",
      `આપના જન્મદિવસના આ પાવન અવસરે ${paper} પરિવાર તરફથી આપને ખૂબ ખૂબ અભિનંદન અને જન્મદિવસની અંતઃકરણપૂર્વકની હાર્દિક શુભેચ્છાઓ!`,
      "",
      `${mla.seat ? `${mla.seat} વિસ્તારના` : "આપના વિસ્તારના"} નાગરિકોની સેવા અને ગુજરાતના વિકાસ માટે આપ જે નિષ્ઠા, લગન અને સમર્પણથી કાર્ય કરી રહ્યા છો, તે સૌ માટે પ્રેરણારૂપ છે. ` +
        "ઈશ્વર આપને દીર્ઘાયુ, ઉત્તમ સ્વાસ્થ્ય અને અખૂટ ઉર્જા આપે, જેથી આપ જનસેવાના કાર્યમાં સતત નવી સિદ્ધિઓ હાંસલ કરતા રહો અને આપનું જીવન સુખ, સમૃદ્ધિ અને આનંદથી ભરપૂર રહે.",
      "",
      `આપના જન્મદિવસ નિમિત્તે આજના ${paper} દૈનિકમાં આપને શુભેચ્છા પાઠવતો વિશેષ સંદેશ પ્રકાશિત કરવામાં આવ્યો છે.`,
      "",
      "ફરી એકવાર જન્મદિવસની ખૂબ ખૂબ શુભકામનાઓ!",
      "",
      "આદર સહ,",
      "તંત્રી",
      `${paper} દૈનિક`,
    ].join("\n"),
  };
}
