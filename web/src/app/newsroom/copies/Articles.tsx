"use client";
// The articles in every copy, word for word: as many as wanted, each with as
// many titles, sub-headings, texts and photos as wanted -- the copies go
// through them in turn (backend/src/editorial/copies.ts articleFor). The day's
// paper takes the same box, `single`: one of each, any article removable
// (backend/src/editorial/articles.ts).
import { useState } from "react";
import type { CopyArticle } from "../api";
import { call, media } from "../api";
import s from "../newsroom.module.css";
import { num } from "../ui/format";
import { Button, Icon, Note, useApp } from "../ui/kit";

/** A photo: picked here, or one the last copies used. */
export type Pic = { file: File; preview: string; small?: boolean } | { url: string };
/** `must`: printed in every copy whatever room it takes; else it prints while there's room. Either one's text may be shortened to fit (7 Nov) */
export interface Art { titles: string[]; decks: string[]; bodies: string[]; pics: Pic[]; must?: boolean; front?: boolean;
  /** the page it prints on in every copy (1: the front page; none: any page, in turn), and printed exactly as given (9 Dec) */
  page?: number; exact?: boolean }
export const blankArt = (): Art => ({ titles: [""], decks: [""], bodies: [""], pics: [] });
/** An article the last copies printed, ready to make them again. */
export const artOf = (a: CopyArticle): Art => ({
  titles: a.titles.length ? a.titles : [""], decks: a.decks.length ? a.decks : [""],
  bodies: a.bodies.length ? a.bodies : [""], pics: a.photos.map((url) => ({ url })), must: !!a.must, front: !!a.front,
  ...(a.front ? { page: 1 } : a.page ? { page: a.page } : {}), exact: !!a.exact,
});
const filled = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
/** How many different ways the copies can print article `a`. */
export const mixesOf = (a: Art) => [filled(a.titles).length, filled(a.decks).length, filled(a.bodies).length, a.pics.length]
  .reduce((p, k) => p * Math.max(1, k), 1);

/** Narrower than this a photo prints soft across two columns (200 ppi). */
const SHARP_WIDTH = 720;
const widthOf = (src: string) => new Promise<number>((ok) => { const i = new Image(); i.onload = () => ok(i.naturalWidth); i.onerror = () => ok(0); i.src = src; });

/** The most photos the paper's own article takes: the most the layout sets side by side. */
export const PAPER_PHOTOS = 4;

export function Articles({ arts, onChange, disabled, count, single }: { arts: Art[]; onChange: (a: Art[]) => void; disabled: boolean; count: number;
  /** the day's paper: one title, sub-heading, text and photo to an article */
  single?: boolean }) {
  const { t, lang } = useApp();
  const set = (i: number, a: Art) => onChange(arts.map((x, k) => (k === i ? a : x)));

  // one list of an article (titles, sub-headings or texts): each line removable, one more added
  const list = (i: number, key: "titles" | "decks" | "bodies", label: "copies.extra.title" | "copies.extra.deck" | "copies.extra.text",
                add: "copies.extra.addTitle" | "copies.extra.addDeck" | "copies.extra.addText", least: number) => {
    const a = arts[i];
    const put = (xs: string[]) => set(i, { ...a, [key]: xs });
    return (
      <div className={s.field}>
        {a[key].map((v, k) => (
          <label key={k} className={s.field}>
            <span className={s.row} style={{ justifyContent: "space-between" }}>
              <span className={s.label}>{t(label, { n: num(lang, k + 1) })}</span>
              {!single && a[key].length > least && <Button kind="quiet" disabled={disabled} aria-label={`${t(label, { n: num(lang, k + 1) })}: ${t("copies.extra.removeItem")}`}
                                                onClick={() => put(a[key].filter((_, j) => j !== k))}>{t("copies.extra.removeItem")}</Button>}
            </span>
            {key === "bodies"
              ? <textarea className={s.textarea} rows={8} value={v} disabled={disabled} onChange={(e) => put(a[key].map((x, j) => (j === k ? e.target.value : x)))} />
              : <input className={s.input} value={v} disabled={disabled} onChange={(e) => put(a[key].map((x, j) => (j === k ? e.target.value : x)))} />}
          </label>
        ))}
        {!single && <span><Button kind="quiet" disabled={disabled} onClick={() => put([...a[key], ""])}>+ {t(add)}</Button></span>}
      </div>
    );
  };

  return (
    <div className={s.field}>
      <span className={s.hint}>{t(single ? "articles.body" : "copies.extra.body")}</span>
      {arts.map((a, i) => {
        const mixes = mixesOf(a);
        return (
          <div key={i} className={s.field} style={{ border: "1px solid var(--hairline)", borderRadius: "var(--r)", padding: 16, marginTop: 8 }}>
            <div className={s.row} style={{ justifyContent: "space-between" }}>
              <strong>{t("copies.article", { n: num(lang, i + 1) })}</strong>
              {(single || arts.length > 1) && <Button kind="danger" icon={Icon.trash()} disabled={disabled}
                                          onClick={() => onChange(arts.filter((_, k) => k !== i))}>{t("copies.article.remove")}</Button>}
            </div>
            <div className={s.grid2} style={{ gap: 16 }}>
              {list(i, "titles", "copies.extra.title", "copies.extra.addTitle", 1)}
              <div className={s.field}>
                <div className={s.thumbsRow}>
                  {a.pics.map((p, k) => (
                    <div key={k} className={s.field} style={{ width: 120, gap: 4 }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={"url" in p ? media(p.url) : p.preview} alt={t("copies.extra.photo", { n: num(lang, k + 1) })} style={{ width: "100%" }} />
                      <Button kind="quiet" disabled={disabled} aria-label={`${t("copies.extra.photo", { n: num(lang, k + 1) })}: ${t("copies.extra.removeItem")}`}
                              onClick={() => set(i, { ...a, pics: a.pics.filter((_, j) => j !== k) })}>{t("copies.extra.removeItem")}</Button>
                    </div>
                  ))}
                  {/* (the paper's own article: up to 3, printed side by side -- the developer, 29 Nov: "i want to add multiple images") */}
                  {!(single && a.pics.length >= PAPER_PHOTOS) && <label className={s.drop} style={{ padding: 8, width: 120 }}>
                    {Icon.image()}<div>{t("copies.extra.pick")}</div>
                    <input type="file" accept="image/jpeg,image/png" multiple disabled={disabled} aria-label={t("copies.extra.pick")}
                           onChange={async (e) => {
                             const files = [...(e.target.files ?? [])]; e.target.value = "";
                             const got: Pic[] = await Promise.all(files.map(async (picked) => {
                               // (kept in memory now: a file moved or deleted after it was picked -- WhatsApp's
                               // downloads go -- could no longer be read when the copies were made, 2 Nov)
                               const f = new File([await picked.arrayBuffer()], picked.name, { type: picked.type });
                               const preview = URL.createObjectURL(f);
                               return { file: f, preview, small: (await widthOf(preview)) < SHARP_WIDTH };
                             }));
                             const pics = [...a.pics, ...got];
                             set(i, { ...a, pics: single ? pics.slice(0, PAPER_PHOTOS) : pics });
                           }} />
                  </label>}
                </div>
                {a.pics.some((p) => "small" in p && p.small) && <Note tone="warn">{t("copies.extra.small")}</Note>}
              </div>
            </div>
            {/* (the developer, 7 Nov: "all the copies at least include ones i tick") */}
            {!single && <label className={s.switch}><input type="checkbox" checked={!!a.must} disabled={disabled} onChange={(e) => set(i, { ...a, must: e.target.checked })} />
              <span>{t("copies.extra.must")}</span></label>}
            {/* (printed exactly as given: its whole text and all its photos, the editor, 9 Dec) */}
            {!single && <label className={s.switch}><input type="checkbox" checked={!!a.exact} disabled={disabled} onChange={(e) => set(i, { ...a, exact: e.target.checked })} />
              <span>{t("copies.extra.exact")}</span></label>}
            {!single && <span className={s.faint}>{t(a.exact ? "copies.extra.exactNote" : a.must || a.page ? "copies.extra.whole" : "copies.extra.shortened")}</span>}
            {/* (the page it goes on in every copy: the developer, 8 Dec the front page, 9 Dec any page) */}
            {/* (the day's paper's own too: 15 Dec, the developer, "the same power ... as in copy") */}
            {<label className={s.field}><span className={s.label}>{t(single ? "articles.page" : "copies.extra.page")}</span>
              <select className={s.select} value={a.page ?? 0} disabled={disabled}
                      onChange={(e) => { const page = Number(e.target.value); set(i, { ...a, front: page === 1, page: page || undefined }); }}>
                <option value={0}>{t(single ? "articles.pageAny" : "copies.extra.pageAny")}</option>
                {[1, 2, 3, 4].map((p) => <option key={p} value={p}>{t("copies.extra.pageN", { n: num(lang, p) })}</option>)}
              </select></label>}
            {list(i, "decks", "copies.extra.deck", "copies.extra.addDeck", 0)}
            {list(i, "bodies", "copies.extra.text", "copies.extra.addText", 1)}
            {!single && filled(a.titles).length > 0 && mixes > 1 && <span className={s.faint}>{count >= mixes
              ? t("copies.extra.plan", { mixes: num(lang, mixes), count: num(lang, count), each: num(lang, Math.round(count / mixes)) })
              : t("copies.extra.planFew", { mixes: num(lang, mixes), count: num(lang, count) })}</span>}
          </div>
        );
      })}
      <span><Button icon={Icon.copies()} disabled={disabled} onClick={() => onChange([...arts, blankArt()])}>{t("copies.article.add")}</Button></span>
    </div>
  );
}

/** Which of the day's stories the articles take the place of in the copies (the same news: never
 * printed twice), asked before the copies are made -- the editor sees what gives way (2 Nov). */
export function Swaps({ date, arts, disabled }: { date: string; arts: Art[]; disabled: boolean }) {
  const { t } = useApp();
  const [got, setGot] = useState<{ key: string; headlines: string[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const articles = arts.map((a) => ({ titles: filled(a.titles), bodies: filled(a.bodies) })).filter((a) => a.titles.length || a.bodies.length);
  const key = JSON.stringify(articles);
  if (!articles.length) return null;
  const ask = async () => {
    setAsking(true); setError("");
    try { setGot({ key, ...(await call<{ headlines: string[] }>(`/api/issues/${date}/copies/swaps`, { json: { articles } })) }); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setAsking(false); }
  };
  // (an answer for articles since changed isn't shown)
  const now = got?.key === key ? got.headlines : null;
  return (
    <div className={s.field}>
      <span><Button disabled={disabled || asking} onClick={ask}>{t(asking ? "copies.swaps.asking" : "copies.swaps.ask")}</Button></span>
      {error && <Note tone="bad">{error}</Note>}
      {now && (now.length
        ? <Note tone="warn">{t("copies.swaps.some")}<ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>{now.map((h) => <li key={h}>{h}</li>)}</ul></Note>
        : <Note>{t("copies.swaps.none")}</Note>)}
    </div>
  );
}
