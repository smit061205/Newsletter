"use client";
// કંપનીઓ / Companies (the developer, 10 Dec: "add 100 companies in tracking ... put them in priority. give me
// power to change that also"): the companies the paper follows, their news written every day and placed higher
// (backend editorial/companies.ts). Each "high" or "normal", other names it's written by, and its own news page.
import { useEffect, useMemo, useState } from "react";
import { call, media } from "../api";
import { TopBar } from "../Shell";
import s from "../newsroom.module.css";
import { num } from "../ui/format";
import { Button, Icon, Note, useApp } from "../ui/kit";

interface Company { id: string; gu: string; name: string; also?: string[]; level: "high" | "normal"; site?: string; /** the other names as typed */ alsoText?: string }
interface Limits { perDay: number; kept: number }
interface Book { companies: Company[]; own: boolean; limits?: Limits; logos?: Record<string, string>; ownLogos?: string[]; logosOn?: boolean }
const withText = (l: Company[]) => l.map((c) => ({ ...c, alsoText: (c.also ?? []).join(", ") }));

export default function Companies() {
  const { t, lang, toast } = useApp();
  const [list, setList] = useState<Company[] | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  // how much of their news (11 Dec: "give me power for setting custom news number limit"), saved apart from the list
  const [limits, setLimits] = useState<{ perDay: string; kept: string } | null>(null);
  const [limitsChanged, setLimitsChanged] = useState(false);
  // the companies' logos (12 Dec): shown as found, printed with their news when it has no photo, unless switched off
  const [logos, setLogos] = useState<Record<string, string>>({});
  const [logosOn, setLogosOn] = useState(true);
  // the editor's own logos (12 Dec): given here, they win over Wikipedia's
  const [ownLogos, setOwnLogos] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const showLogo = (id: string, b: { url: string | null; own: boolean }) => {
    setLogos((m) => { const n = { ...m }; if (b.url) n[id] = b.url; else delete n[id]; return n; });
    setOwnLogos((x) => { const n = new Set(x); if (b.own) n.add(id); else n.delete(id); return n; });
  };
  const giveLogo = async (id: string, f: File | undefined) => {
    if (!f) return;
    try {
      const base64 = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = () => bad(new Error(t("co.logoBad"))); r.readAsDataURL(f); });
      showLogo(id, await call<{ url: string | null; own: boolean }>(`/api/companies/${encodeURIComponent(id)}/logo`, { json: { base64 } }));
      toast(t("co.logoGiven"));
    } catch { setError(t("co.logoBad")); }
  };
  const takeLogo = async (id: string) => {
    try { showLogo(id, await call<{ url: string | null; own: boolean }>(`/api/companies/${encodeURIComponent(id)}/logo`, { method: "DELETE" })); toast(t("co.logoTaken")); }
    catch (e) { setError((e as Error).message); }
  };
  const switchLogos = async (on: boolean) => {
    setLogosOn(on);
    try { const b = await call<{ logosOn: boolean }>("/api/companies/logos", { json: { on } }); setLogosOn(b.logosOn); toast(t(b.logosOn ? "co.logosOnSaved" : "co.logosOffSaved")); }
    catch (e) { setError((e as Error).message); setLogosOn(!on); }
  };
  const showLimits = (l: Limits) => { setLimits({ perDay: String(l.perDay), kept: String(l.kept) }); setLimitsChanged(false); };

  useEffect(() => { call<Book>("/api/companies").then((b) => { setList(withText(b.companies)); if (b.limits) showLimits(b.limits); setLogos(b.logos ?? {}); setOwnLogos(new Set(b.ownLogos ?? [])); setSaved(new Set(b.companies.map((x) => x.id))); setLogosOn(b.logosOn !== false); }).catch((e) => setError(e.message)); }, []);
  const setLimit = (k: "perDay" | "kept", v: string) => { setLimits((l) => ({ ...l!, [k]: v.replace(/[^0-9૦-૯]/g, "").replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0ae6)) })); setLimitsChanged(true); };
  const saveLimits = async () => {
    setError("");
    try {
      const b = await call<{ limits: Limits }>("/api/companies/limits", { json: { perDay: Number(limits!.perDay || 0), kept: Number(limits!.kept || 0) } });
      showLimits(b.limits); toast(t("co.limitsSaved"));
    } catch (e) { setError((e as Error).message); }
  };
  const set = (id: string, change: Partial<Company>) => { setList((l) => l!.map((c) => (c.id === id ? { ...c, ...change } : c))); setChanged(true); };
  const remove = (id: string) => { setList((l) => l!.filter((c) => c.id !== id)); setChanged(true); };
  const add = () => { setList((l) => [{ id: `c-${Date.now().toString(36)}`, gu: "", name: "", level: "high" }, ...l!]); setQuery(""); setChanged(true); };
  const save = async () => {
    setSaving(true); setError("");
    try {
      const b = await call<Book>("/api/companies", { json: { companies: list!.map(({ alsoText, ...c }) => ({ ...c, also: (alsoText ?? "").split(",").map((x) => x.trim()).filter(Boolean) })) } });
      setList(withText(b.companies)); setChanged(false); toast(t("co.saved"));
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  };
  const reset = async () => {
    if (!confirm(t("co.resetAsk"))) return;
    const b = await call<Book>("/api/companies/reset", { method: "POST" });
    setList(withText(b.companies)); setChanged(false); toast(t("co.saved"));
  };
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list ?? []).filter((c) => !q || `${c.gu} ${c.name} ${c.alsoText ?? ""}`.toLowerCase().includes(q));
  }, [list, query]);
  const high = (list ?? []).filter((c) => c.level === "high").length;

  return (
    <div className={s.inner}>
      <TopBar title={t("co.title")} />
      <p className={s.muted} style={{ margin: 0 }}>{t("co.intro")}</p>
      {error && <Note tone="bad">{error}</Note>}
      {limits && (
        <div className={s.card} style={{ display: "grid", gap: 10 }}>
          <strong>{t("co.limits")}</strong>
          <div className={s.row} style={{ flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
            <label className={s.field} style={{ maxWidth: 260 }}><span className={s.label}>{t("co.perDay")}</span>
              <input className={s.input} inputMode="numeric" value={limits.perDay} onChange={(e) => setLimit("perDay", e.target.value)} /></label>
            <label className={s.field} style={{ maxWidth: 260 }}><span className={s.label}>{t("co.kept")}</span>
              <input className={s.input} inputMode="numeric" value={limits.kept} onChange={(e) => setLimit("kept", e.target.value)} /></label>
            <Button kind="primary" icon={Icon.check()} onClick={saveLimits} disabled={!limitsChanged}>{t("co.save")}</Button>
          </div>
          <p className={s.faint} style={{ margin: 0 }}>{t("co.limitsNote")}</p>
          <label className={s.row} style={{ gap: 8, cursor: "pointer" }}>
            <input type="checkbox" checked={logosOn} onChange={(e) => switchLogos(e.target.checked)} />
            <span>{t("co.logos")}</span>
          </label>
          <p className={s.faint} style={{ margin: 0 }}>{t("co.logosNote")}</p>
        </div>
      )}
      <div className={s.card}>
        <div className={s.row} style={{ flexWrap: "wrap", gap: 8 }}>
          <Button kind="primary" icon={Icon.check()} onClick={save} disabled={!changed || saving}>{t("co.save")}</Button>
          <Button onClick={add}>{t("co.add")}</Button>
          <input className={s.input} style={{ flex: 1, minWidth: 200 }} placeholder={t("co.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <Button kind="quiet" onClick={reset}>{t("co.reset")}</Button>
        </div>
        {list && <p className={s.faint}>{t("co.count", { n: num(lang, list.length), h: num(lang, high) })}</p>}
        {changed && <Note tone="warn">{t("co.unsaved")}</Note>}
        <div className={s.list}>
          {shown.map((c, i) => (
            <div key={c.id || `new-${i}`} className={s.card} style={{ display: "grid", gap: 8, gridTemplateColumns: "1fr 1fr", padding: 12 }}>
              <label className={s.field}><span className={s.label}>{t("co.gu")}</span>
                <input className={s.input} value={c.gu} onChange={(e) => set(c.id, { gu: e.target.value })} /></label>
              <label className={s.field}><span className={s.label}>{t("co.name")}</span>
                <input className={s.input} value={c.name} onChange={(e) => set(c.id, { name: e.target.value })} /></label>
              <label className={s.field}><span className={s.label}>{t("co.also")}</span>
                <input className={s.input} value={c.alsoText ?? ""} onChange={(e) => set(c.id, { alsoText: e.target.value })} /></label>
              <label className={s.field}><span className={s.label}>{t("co.site")}</span>
                <input className={s.input} placeholder="https://" value={c.site ?? ""} onChange={(e) => set(c.id, { site: e.target.value })} /></label>
              <div className={s.row} style={{ gridColumn: "1 / -1", justifyContent: "space-between" }}>
                <span className={s.row} style={{ gap: 8 }}>
                  {logos[c.id] ? <img src={media(logos[c.id])} alt="" style={{ height: 32, border: "1px solid var(--line, #ddd)", borderRadius: 4 }} /> : <span className={s.faint}>{t("co.noLogo")}</span>}
                  {saved.has(c.id) && <label className={s.faint} style={{ cursor: "pointer", textDecoration: "underline" }}>
                    {t(logos[c.id] ? "co.logoChange" : "co.logoGive")}
                    <input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; giveLogo(c.id, f); }} />
                  </label>}
                  {ownLogos.has(c.id) && <button type="button" className={s.faint} style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline", padding: 0 }} onClick={() => takeLogo(c.id)}>{t("co.logoTake")}</button>}
                </span>
                <div className={s.segmented} role="group" aria-label={t("co.level")}>
                  <button aria-pressed={c.level === "high"} onClick={() => set(c.id, { level: "high" })}>{t("co.high")}</button>
                  <button aria-pressed={c.level === "normal"} onClick={() => set(c.id, { level: "normal" })}>{t("co.normal")}</button>
                </div>
                <Button kind="danger" icon={Icon.trash()} onClick={() => remove(c.id)}>{t("co.remove")}</Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
