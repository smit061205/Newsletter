"use client";
// નકલો / Copies (the developer, 6 Nov: a screen of its own; the sister papers are on
// Other papers, ../others): copies of the day's paper -- how many, what the AI rewords,
// how far the stories move -- made in the background, each copy a print PDF
// with its masthead, page headers and footer left empty for the paper's own
// (backend/src/editorial/copies.ts), or printed on the designs of the paper it
// goes to (./Designs.tsx).
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { batchProgress, call, media, type CopiesRun, type IssueInfo, type Job, type Mla, type PaperDesigns, type PaperLang, type Reword, type Shuffle } from "../api";
import { TopBar, useStatus } from "../Shell";
import s from "../newsroom.module.css";
import { BatchTime } from "../ui/BatchTime";
import { copyDoing, num, rupees } from "../ui/format";
import { Badge, Button, Empty, Icon, Note, Ring, useApp } from "../ui/kit";
import type { StringKey } from "../ui/strings";
import { artOf, Articles, blankArt, Swaps, type Art } from "./Articles";
import { designName, Designs } from "./Designs";

const REWORDS: Reword[] = ["headline", "headlineDeck", "all"];
const LANGS: PaperLang[] = ["gu", "hi", "ur"];
const SHUFFLES: Shuffle[] = ["keepLead", "anywhere", "samePage"];
/** The most copies at once. */
const MOST = 50;

const toBase64 = (f: File) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1]);
  r.onerror = () => bad(new Error("couldn't read that file"));
  r.readAsDataURL(f);
});

export default function Copies() {
  const { t, lang, date, toast, pdf } = useApp();
  const { status } = useStatus();
  const [info, setInfo] = useState<IssueInfo | null>(null);
  const [run, setRun] = useState<CopiesRun | null>(null);
  const [minutesPerCopy, setMinutesPerCopy] = useState(3);
  const [count, setCount] = useState(3);
  const [reword, setReword] = useState<Reword>("headlineDeck");
  const [shuffle, setShuffle] = useState<Shuffle>("keepLead");
  const [paperLang, setPaperLang] = useState<PaperLang>("gu");
  const translated = paperLang !== "gu";
  // 4 pages (the day's paper) or 8 (the 8-page paper, Gujarati only, once the evening has made it)
  const [pageChoice, setPageChoice] = useState<4 | 8>(4);
  const pages = translated || !info?.eight ? 4 : pageChoice;
  // articles in every copy (a customer's), word for word, their titles, sub-headings, texts and photos in turn
  const [useExtra, setUseExtra] = useState(false);
  const [arts, setArts] = useState<Art[]>([blankArt()]);
  const [xTouched, setXTouched] = useState(false);
  const [error, setError] = useState("");
  // an MLA's birthday on the copies' printed date: the card printed in them only when chosen
  const [mlas, setMlas] = useState<Mla[]>([]);
  const [birthday, setBirthday] = useState(false);
  useEffect(() => { setMlas([]); setBirthday(false); if (date) call<Mla[]>(`/api/mlas/day?date=${date}`).then(setMlas).catch(() => {}); }, [date]);
  const has = !!status?.issue;
  // other papers' titles, headers and footers, and which copy goes to which
  const [designs, setDesigns] = useState<PaperDesigns>({ designs: [], copies: {} });
  useEffect(() => { call<PaperDesigns>("/api/designs").then(setDesigns).catch(() => {}); }, []);
  const paperOf = (n: number) => designs.designs.find((d) => d.id === designs.copies[String(n)]);

  const load = useCallback(() => {
    call<CopiesRun | null>(`/api/issues/${date}/copies`).then(setRun).catch(() => {});
  }, [date]);
  // the last copies' articles, ready to make them again
  const lastArticles = run?.articles ?? (run?.extra ? [{ titles: run.extra.titles, decks: run.extra.deck ? [run.extra.deck] : [],
                                                          bodies: [run.extra.body], photos: run.extra.photos }] : undefined);
  const lastKey = JSON.stringify(lastArticles ?? null);
  useEffect(() => {
    if (!lastArticles?.length || xTouched) return;
    setUseExtra(true);
    setArts(lastArticles.map(artOf));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey, xTouched]);
  useEffect(() => {
    setInfo(null); setRun(null); setError("");
    if (!has) return;
    call<IssueInfo>(`/api/issues/${date}`).then(setInfo).catch(() => {});
    // a copy takes about as long as laying out the day's pages did
    call<Job[]>(`/api/jobs?date=${date}`).then((js) => {
      const b = js.flatMap((j) => j.steps).find((x) => x.name === "build" && x.status === "done" && x.startedAt && x.endedAt);
      if (b) setMinutesPerCopy(Math.max(1, (Date.parse(b.endedAt!) - Date.parse(b.startedAt!)) / 60_000));
    }).catch(() => {});
    load();
  }, [date, has, load]);
  const running = run?.status === "running";
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(load, 3000);
    return () => clearInterval(tick);
  }, [running, load]);

  const [stopping, setStopping] = useState(false);
  useEffect(() => { if (!running) setStopping(false); }, [running]);
  const stop = async () => {
    if (!window.confirm(t("stop.confirm"))) return;
    setStopping(true);
    try { await call(`/api/issues/${date}/copies/stop`, { json: {} }); load(); } catch (e) { setError((e as Error).message); setStopping(false); }
  };
  const make = async () => {
    setError("");
    const withExtra = useExtra && !translated;
    const lines = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
    const missing = withExtra ? arts.findIndex((a) => !lines(a.titles).length || !lines(a.bodies).length) : -1;
    if (missing >= 0) { setError(t("copies.extra.need", { n: num(lang, missing + 1) })); return; }
    try {
      const articles = withExtra ? await Promise.all(arts.map(async (a) => ({
        titles: lines(a.titles), decks: lines(a.decks), bodies: lines(a.bodies), must: !!a.must, front: a.page === 1 || (!a.page && !!a.front), ...(a.page ? { page: a.page } : {}), exact: !!a.exact,
        photos: await Promise.all(a.pics.map(async (p) => ("url" in p ? { url: p.url } : { name: p.file.name, base64: await toBase64(p.file) }))),
      }))) : [];
      setXTouched(true);
      setRun(await call<CopiesRun>(`/api/issues/${date}/copies`, { json: { count, reword, shuffle, lang: paperLang, articles, pages, ...(birthday && mlas.length && !translated ? { birthday: true } : {}) } }));
      toast(t("copies.making", { done: num(lang, 1), total: num(lang, count) }));
    } catch (e) { setError((e as Error).message); }
  };
  // the estimate from what this paper's copies really cost and took (learned by the
  // engine from each batch): every story of the day is worded, placed or not; a
  // translation is paid once, however many copies
  const stories = (info?.report.placed.length ?? 25) + (info?.report.leftOut.length ?? 0);
  const rate = (k: string) => status?.costRates?.[k] ?? 0;
  const estimate = translated ? stories * rate(`translate-${paperLang}`) : count * stories * rate(reword);
  // (an 8-page copy lays out its last page and four more: about half as long again)
  const minutes = Math.max(1, Math.round(count * (status?.copyMinutes ?? minutesPerCopy) * (pages === 8 ? 1.5 : 1) + (translated ? 1 : 0)));
  const paperBusy = !!status?.running && status.running.date === date;
  const issueNo = info?.report.issueNumber ?? status?.issue?.issueNumber ?? 0;
  const paperName = status?.paper.name.split(" (")[0] ?? "Capital Kranti";
  // what a copy is doing, in plain words
  const whatOf = (w: string): string => copyDoing(lang, w);
  // a copy's print PDF, or (`corel`) the one whose text stays text in CorelDRAW
  // a copy's file name: on its paper's design, that paper's
  const nameOf = (n: number, corel = true) => {
    const paper = paperOf(n);
    return `${paper ? designName(paper.name) : `${paperName} ${issueNo}`} - ${lang === "gu" ? "નકલ" : "copy"} ${n}${run && run.lang !== "gu" ? ` (${run.lang})` : ""} - ${date.split("-").reverse().join("-")}${corel ? " - CorelDRAW" : ""}.pdf`;
  };
  const open = (n: number, corel = false) => {
    const paper = paperOf(n);
    // (a paper's designs changed: the copy fetched afresh)
    const v = `${run?.endedAt ?? ""}${paper ? `|${paper.id}` : ""}`;
    return pdf({
      url: media(`/api/issues/${date}/copies/${n}.${corel ? "editable." : ""}pdf?t=${encodeURIComponent(v)}`),
      title: `${paper ? `${designName(paper.name)} · ` : ""}${corel ? t("corel.title", { what: t("copies.pdfTitle", { issue: num(lang, issueNo), n: num(lang, n) }) })
        : t("copies.pdfTitle", { issue: num(lang, issueNo), n: num(lang, n) })}`,
      fileName: nameOf(n, corel),
    });
  };

  if (!has) {
    return (
      <div className={s.inner}>
        <TopBar title={t("nav.copies")} />
        <div className={s.card}><Empty icon={Icon.copies()} title={t("copies.none")}><Link className={`${s.btn} ${s.primary}`} href="/newsroom">{t("today.make")}</Link></Empty></div>
      </div>
    );
  }
  return (
    <div className={s.inner}>
      <TopBar title={t("nav.copies")} />
      <section className={s.card}>
        <h2 className={s.cardTitle}>{t("copies.title")}</h2>
        <p className={s.muted} style={{ margin: 0 }}>{t("copies.body")}</p>
        <div className={s.grid2} style={{ gap: 24 }}>
          <div className={s.field}>
            <span className={s.label}>{t("copies.count")}</span>
            <input className={`${s.input} ${s.countInput}`} type="number" min={1} max={MOST} value={count} disabled={running}
                   onChange={(e) => setCount(Math.max(1, Math.min(MOST, Math.round(Number(e.target.value) || 1))))} aria-label={t("copies.count")} />
            <span className={s.label} style={{ marginTop: 12 }}>{t("copies.shuffle")}</span>
            <div className={s.choices} role="radiogroup" aria-label={t("copies.shuffle")}>
              {SHUFFLES.map((k) => (
                <label key={k} className={s.choice}><input type="radio" name="shuffle" checked={shuffle === k} disabled={running} onChange={() => setShuffle(k)} />
                  <span>{t(`copies.shuffle.${k}` as StringKey)}</span></label>
              ))}
            </div>
          </div>
          <div className={s.field}>
            <span className={s.label}>{t("copies.lang")}</span>
            <div className={s.segmented} role="radiogroup" aria-label={t("copies.lang")}>
              {LANGS.map((k) => <button key={k} type="button" aria-pressed={paperLang === k} disabled={running} onClick={() => setPaperLang(k)}>{t(`lang.${k}` as StringKey)}</button>)}
            </div>
            <span className={s.label} style={{ marginTop: 12 }}>{t("copies.pages")}</span>
            <div className={s.segmented} role="radiogroup" aria-label={t("copies.pages")}>
              {([4, 8] as const).map((k) => <button key={k} type="button" aria-pressed={pages === k} disabled={running || (k === 8 && (translated || !info?.eight))}
                                                   onClick={() => setPageChoice(k)}>{t("copies.pages.n", { n: num(lang, k) })}</button>)}
            </div>
            {!translated && !info?.eight && <span className={s.hint}>{t("copies.pages.none")}</span>}
            {translated ? <Note tone="good">{t("copies.translated")}</Note> : <>
              <span className={s.label} style={{ marginTop: 12 }}>{t("copies.reword")}</span>
              <div className={s.choices} role="radiogroup" aria-label={t("copies.reword")}>
                {REWORDS.map((k) => (
                  <label key={k} className={s.choice}><input type="radio" name="reword" checked={reword === k} disabled={running} onChange={() => setReword(k)} />
                    <span>{t(`copies.reword.${k}` as StringKey)}</span></label>
                ))}
              </div>
              <span className={s.hint}>{t("copies.reword.note")}</span>
            </>}
          </div>
        </div>
        {!translated && <>
          <label className={s.choice}><input type="checkbox" checked={useExtra} disabled={running} onChange={(e) => { setXTouched(true); setUseExtra(e.target.checked); }} />
            <span><strong>{t("copies.extra")}</strong></span></label>
          {useExtra && <Articles arts={arts} onChange={(x) => { setXTouched(true); setArts(x); }} disabled={running} count={count} />}
          {useExtra && <Swaps date={date} arts={arts} disabled={running} />}
          {mlas.length > 0 && <label className={s.choice}><input type="checkbox" checked={birthday} disabled={running} onChange={(e) => setBirthday(e.target.checked)} />
            <span><strong>{t("bday.copies")}</strong><br /><span className={s.hint}>{t("bday.copies.who", { names: mlas.map((m) => m.name).join(", ") })}</span></span></label>}
        </>}
        {error && <Note tone="bad">{error}</Note>}
        {paperBusy && <Note tone="warn">{t("copies.busyPaper")}</Note>}
        <div className={s.row} style={{ justifyContent: "space-between" }}>
          <span className={s.faint}>{t("copies.estimate", { cost: rupees(lang, estimate, status?.inrPerUsd ?? 88), min: num(lang, Math.max(1, minutes)) })}</span>
          <Button kind="primary" big icon={Icon.copies()} onClick={make} disabled={running || paperBusy || !status?.openrouterKey}>{t("copies.make")}</Button>
        </div>
        {!status?.openrouterKey && <Note tone="warn">{t("today.setup.body")}</Note>}
        {run && run.files.length > 0 && !running && <p className={s.faint} style={{ margin: 0 }}>{t("copies.replace")}</p>}
      </section>

      {run && (
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.cardTitle}>{running ? t("copies.making", { done: num(lang, Math.min(run.count, run.done + 1)), total: num(lang, run.count) })
              : t("copies.done", { n: num(lang, run.files.length) })}</h2>
            <span className={s.faint}>{t(`lang.${run.lang ?? "gu"}` as StringKey)} · {run.lang && run.lang !== "gu" ? t("copies.translatedShort") : t(`copies.reword.${run.reword}` as StringKey)} · {t(`copies.shuffle.${run.shuffle}` as StringKey)}{run.pages === 8 ? ` · ${t("copies.pages.n", { n: num(lang, 8) })}` : ""}</span>
          </div>
          {running && (
            <div className={s.ringWrap}>
              <Ring pct={batchProgress(run, run.count * (status?.copyMinutes ?? minutesPerCopy)).share * 100} />
              <div className={s.heroText}>
                <span className={s.muted}>{t("today.making.left", { min: num(lang, batchProgress(run, run.count * (status?.copyMinutes ?? minutesPerCopy)).minutes) })}</span>
                {Object.entries(run.parts ?? {}).filter(([, p]) => p.share < 1).map(([label, p]) => (
                  <span key={label} className={s.faint}>{label.replace(/^copy (\d+)$/, (_, n) => t("copies.copy", { n: num(lang, n) }))}: {whatOf(p.what)} · {num(lang, Math.round(p.share * 100))}%</span>
                ))}
              </div>
            </div>
          )}
          {running && <div className={s.row} style={{ justifyContent: "flex-end" }}>
            <Button kind="danger" onClick={stop} disabled={stopping}>{stopping ? t("stop.stopping") : t("stop.copies")}</Button></div>}
          {run.status === "stopped" && <Note tone="warn">{t("stop.done")}</Note>}
          {run.status === "failed" && <Note tone="bad">{t("copies.failed", { error: run.error ?? "" })}</Note>}
          <div className={s.copyGrid}>
            {run.files.map((f) => (
              <div key={f.n} className={s.copyCard}>
                <div className={s.row} style={{ justifyContent: "space-between" }}>
                  <strong>{t("copies.copy", { n: num(lang, f.n) })}</strong>
                  <Badge tone={f.ready ? "good" : "warn"} dot>{f.ready ? t("archive.ready") : t("archive.look")}</Badge>
                </div>
                <Button icon={Icon.print()} onClick={() => open(f.n)}>{t("copies.open")}</Button>
                <Button kind="quiet" icon={Icon.download()} onClick={() => open(f.n, true)}>{t("corel.pdf")}</Button>
                {paperOf(f.n) && <span className={s.faint} style={{ overflowWrap: "anywhere" }}>{designName(paperOf(f.n)!.name)}</span>}
              </div>
            ))}
          </div>
          <BatchTime run={run} />
          <div className={s.row} style={{ justifyContent: "space-between" }}>
            <span className={s.faint}>{t("copies.cost", { cost: rupees(lang, run.cost, status?.inrPerUsd ?? 88) })}</span>
          </div>
          <details className={s.details}>
            <summary>{t("today.details")}</summary>
            <div className={s.logBox}>{run.log.map((l, i) => <div key={i}>{l}</div>)}</div>
          </details>
        </section>
      )}
      <Designs designs={designs} onChange={setDesigns} run={run} date={date} nameOf={(n) => nameOf(n)} />
    </div>
  );
}
