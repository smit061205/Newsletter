"use client";
// જન્મદિવસ / Birthdays (the developer, 7 Dec): on a Gujarat MLA's birthday the paper prints a small
// card with their photo and the paper's wishes on page 3 (backend editorial/birthdays.ts). Here: the
// birthdays of the next two weeks, each with a mail ready to send from the editor's own mail (the app
// never sends it), their photos (found on Wikipedia, or added by the editor), and the MLAs' list.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call, media, type Birthday, type MailAccount, type Mla, type MlaBook } from "../api";
import { TopBar } from "../Shell";
import s from "../newsroom.module.css";
import { longDate, num, shortDate } from "../ui/format";
import { Badge, Button, Dialog, Empty, Icon, Note, useApp } from "../ui/kit";

const toBase64 = (f: File) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1]);
  r.onerror = () => bad(new Error("couldn't read that file"));
  r.readAsDataURL(f);
});
/** The day a moment falls on in India (a mail sent at 1 am is that day's, not the day before by UTC). */
const inIndia = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
/** How many of the list show before a search. */
const SHOWN = 30;

export default function Birthdays() {
  const { t, lang, toast } = useApp();
  const [book, setBook] = useState<MlaBook | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [mail, setMail] = useState<Birthday | null>(null);
  const listFile = useRef<HTMLInputElement>(null);

  const load = useCallback(() => { call<MlaBook>("/api/mlas").then((b) => { setBook(b); setError(""); }).catch((e) => setError(e.message)); }, []);
  useEffect(() => { load(); }, [load]);

  // the card in the paper, on or off; tonight's paper, if made, is laid out again (10 Dec)
  const setPrint = async (on: boolean) => {
    setBook((b) => (b ? { ...b, print: on } : b));
    try {
      const r = await call<{ print?: boolean; rebuilding?: string } | { job?: unknown }>("/api/mlas/print", { json: { on } });
      if (!("print" in r) || r.rebuilding) toast(t("bday.print.redo"));
    } catch (e) { setError((e as Error).message); load(); }
  };

  const addList = async (f: File | undefined) => {
    if (!f) return;
    setError("");
    try {
      const r = await call<{ count: number; noDate: number }>("/api/mlas/import", { json: { csv: await f.text() } });
      toast(t("bday.list.added", { n: num(lang, r.count) }) + (r.noDate ? ` · ${t("bday.list.noDate", { n: num(lang, r.noDate) })}` : ""));
      load();
    } catch (e) { setError((e as Error).message); }
  };

  const found = useMemo(() => {
    const all = book?.mlas ?? [];
    const q = query.trim().toLowerCase();
    return q ? all.filter((m) => `${m.name} ${m.seat ?? ""}`.toLowerCase().includes(q)) : all;
  }, [book, query]);

  return (
    <div className={s.inner}>
      <TopBar title={t("bday.title")} />
      <p className={s.muted} style={{ margin: 0 }}>{t("bday.intro")}</p>
      {error && <Note tone="bad">{error}</Note>}

      {book && (
        <div className={s.card}>
          <label className={s.switch}><input type="checkbox" checked={book.print} onChange={(e) => setPrint(e.target.checked)} /><span>{t("bday.print")}</span></label>
          {!book.print && <p className={s.muted} style={{ margin: 0 }}>{t("bday.print.off")}</p>}
        </div>
      )}

      {book && book.mlas.length > 0 && (
        <div className={s.card}>
          <h2 className={s.cardTitle}>{t("bday.coming")}</h2>
          {book.upcoming.length === 0 ? <p className={s.muted} style={{ margin: 0 }}>{t("bday.none")}</p> : (
            <div className={s.list}>
              {book.upcoming.map((b) => (
                <MlaRow key={`${b.date}-${b.mla.id}`} mla={b.mla} onChange={load}
                  meta={[longDate(lang, b.date), t("bday.age", { n: num(lang, b.age) }), b.mla.seat].filter(Boolean).join(" · ")}
                  badge={<>{book.print && b.date === book.paperDate && <Badge tone="accent" dot>{t("bday.inPaper")}</Badge>}{b.sent && <Badge tone="good">{t("bday.mail.badge")}</Badge>}</>}
                  extra={<Button kind="primary" icon={Icon.external()} onClick={() => setMail(b)}>{t("bday.mail")}</Button>} />
              ))}
            </div>
          )}
        </div>
      )}

      {book && book.mlas.length > 0 && <AccountCard account={book.account} onChange={load} />}

      <div className={s.card}>
        <div className={s.cardHead}>
          <h2 className={s.cardTitle}>{t("bday.list")}</h2>
          <Button icon={Icon.publish()} onClick={() => listFile.current?.click()}>{book?.mlas.length ? t("bday.list.replace") : t("bday.list.add")}</Button>
          <input ref={listFile} type="file" accept=".csv,text/csv" hidden onChange={(e) => { addList(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        {!book ? null : book.mlas.length === 0 ? (
          <Empty icon={Icon.cake()} title={t("bday.list")}>{t("bday.list.empty")}</Empty>
        ) : <>
          <span className={s.hint}>{t("bday.list.count", { n: num(lang, book.mlas.length), date: book.at ? shortDate(lang, book.at.slice(0, 10)) : "" })}</span>
          <input className={s.input} type="search" value={query} placeholder={t("bday.search")} aria-label={t("bday.search")} onChange={(e) => setQuery(e.target.value)} />
          <div className={s.list}>
            {found.slice(0, SHOWN).map((m) => (
              <MlaRow key={m.id} mla={m} onChange={load}
                meta={[m.born ? t("bday.born", { date: longDate(lang, m.born, true) }) : "", m.seat].filter(Boolean).join(" · ")} />
            ))}
          </div>
          {found.length > SHOWN && <span className={s.hint}>{t("bday.search.more", { n: num(lang, found.length - SHOWN) })}</span>}
        </>}
      </div>

      {mail && book && <MailDialog b={mail} account={book.account} onClose={() => setMail(null)} onSent={load} />}
    </div>
  );
}

/** One MLA: their photo (and where it came from), name, a line about them, and what can be done. */
function MlaRow({ mla, meta, badge, extra, onChange }: { mla: Mla; meta: string; badge?: React.ReactNode; extra?: React.ReactNode; onChange: () => void }) {
  const { t, toast } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState<"" | "find" | "add" | "remove">("");
  const act = async (what: "find" | "add" | "remove", f?: File) => {
    setWorking(what);
    try {
      if (what === "add" && f) {
        if (!/^image\/(jpeg|png)$/.test(f.type)) throw new Error(t("ads.image"));
        await call(`/api/mlas/${encodeURIComponent(mla.id)}/photo`, { json: { base64: await toBase64(f) } });
      } else if (what === "remove") {
        if (!window.confirm(t("bday.photo.removeAsk"))) return;
        await call(`/api/mlas/${encodeURIComponent(mla.id)}/photo`, { method: "DELETE" });
      } else if (what === "find") {
        const m = await call<Mla | null>(`/api/mlas/${encodeURIComponent(mla.id)}/find`, { json: {} });
        if (!m?.photo) toast(t("bday.photo.notFound"));
      }
      onChange();
    } catch (e) { toast((e as Error).message); }
    finally { setWorking(""); }
  };
  return (
    <div className={s.mlaRow}>
      {mla.photo ? <img className={s.mlaPhoto} src={media(mla.photo.url)} alt={mla.name} /> : <span className={s.mlaPhoto} data-none="true">{Icon.image()}</span>}
      <div className={s.mlaText}>
        <span className={s.listTitle}>{mla.name} {badge}</span>
        <span className={s.listMeta}>{meta}</span>
        <span className={s.faint}>{mla.photo ? (mla.photo.from === "editor" ? t("bday.photo.mine") : t("bday.photo.wiki")) : t("bday.photo.none")}</span>
      </div>
      <div className={s.mlaActions}>
        {extra}
        <Button icon={Icon.image()} disabled={!!working} onClick={() => file.current?.click()}>{mla.photo ? t("bday.photo.change") : t("bday.photo.add")}</Button>
        {!mla.photo && <Button kind="quiet" icon={Icon.search()} disabled={!!working} onClick={() => act("find")}>{working === "find" ? t("bday.photo.finding") : t("bday.photo.find")}</Button>}
        {mla.photo && <Button kind="quiet" icon={Icon.trash()} disabled={!!working} onClick={() => act("remove")}>{t("bday.photo.remove")}</Button>}
        <input ref={file} type="file" accept="image/jpeg,image/png" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) act("add", f); }} />
      </div>
    </div>
  );
}

/** The mail to the MLA: who to, its subject and its letter, read (and changed if need be) and sent from the
 * paper's mail with one click -- never by itself. Without the paper's mail set up: opened in the editor's own
 * mail or copied. (A Gujarati letter is far too long for a mail link, Windows cuts it short: the link carries the
 * address and subject, and the letter is copied, to be pasted in.) */
function MailDialog({ b, account, onClose, onSent }: { b: Birthday; account: MailAccount; onClose: () => void; onSent: () => void }) {
  const { t, lang, toast } = useApp();
  const [to, setTo] = useState(b.mail.to);
  const [subject, setSubject] = useState(b.mail.subject);
  const [body, setBody] = useState(b.mail.body);
  const [sent, setSent] = useState(b.sent);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const ready = !!account.from && account.password;
  const copy = async (text: string, said = t("bday.mail.copied")) => {
    try { await navigator.clipboard.writeText(text); toast(said); } catch { toast(t("bday.mail.copied")); }
  };
  const open = async () => {
    await copy(body, t("bday.mail.pasted"));
    window.location.href = `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(subject)}`;
  };
  const sendIt = async () => {
    if (sent && !window.confirm(t("bday.mail.againAsk"))) return;
    setSending(true); setError("");
    try {
      const r = await call<{ sent: string }>(`/api/mlas/${encodeURIComponent(b.mla.id)}/send`, { json: { date: b.date, to: to.trim(), subject, text: body } });
      setSent(r.sent);
      toast(t("bday.mail.sentNow", { name: b.mla.name }));
      onSent();
    } catch (e) { setError((e as Error).message); }
    finally { setSending(false); }
  };
  return (
    <Dialog onClose={onClose}>
      <h2 className={s.cardTitle}>{t("bday.mail.title", { name: b.mla.name })}</h2>
      {sent && <Note tone="good">{t("bday.mail.sentOn", { date: longDate(lang, inIndia(sent)) })}</Note>}
      <label className={s.field}>
        <span className={s.label}>{t("bday.mail.to")}</span>
        <input className={s.input} type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        {!b.mail.to && !to && <span className={s.hint}>{t("bday.mail.noAddress")}</span>}
      </label>
      <label className={s.field}>
        <span className={s.label}>{t("bday.mail.subject")}</span>
        <input className={s.input} value={subject} onChange={(e) => setSubject(e.target.value)} />
      </label>
      <textarea className={s.textarea} rows={12} value={body} onChange={(e) => setBody(e.target.value)} aria-label={t("bday.mail.subject")} />
      <span className={s.hint}>{ready ? t("bday.mail.edit") : t("bday.mail.setupFirst")}</span>
      {!ready && <span className={s.hint}>{t("bday.mail.hint")}</span>}
      {error && <Note tone="bad">{error}</Note>}
      <div className={`${s.row} ${s.dialogFoot}`}>
        {!ready && to && <Button onClick={() => copy(to)}>{t("bday.mail.copyTo")}</Button>}
        <Button onClick={() => copy(body)}>{t("bday.mail.copy")}</Button>
        {!ready && to && <Button kind="primary" icon={Icon.external()} onClick={open}>{t("bday.mail.open")}</Button>}
        {ready && <Button kind="primary" icon={Icon.publish()} disabled={sending || !to.trim() || !body.trim()} onClick={sendIt}>
          {sending ? t("bday.mail.sending") : sent ? t("bday.mail.again") : t("bday.mail.send")}</Button>}
        <Button kind="quiet" onClick={onClose}>{t("common.close")}</Button>
      </div>
    </Dialog>
  );
}

/** The paper's own mail: the address the birthday mails go from, its app password (kept, never shown), a test mail. */
function AccountCard({ account, onChange }: { account: MailAccount; onChange: () => void }) {
  const { t, toast } = useApp();
  const [from, setFrom] = useState(account.from ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await call<MailAccount>("/api/mlas/account", { json: { from, ...(password ? { password } : {}) } });
      setPassword("");
      toast(t("settings.saved"));
      onChange();
    } catch (x) { setError((x as Error).message); }
    finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true); setError("");
    try { await call("/api/mlas/account-test", { json: {} }); toast(t("bday.acct.tested", { from: account.from ?? "" })); }
    catch (x) { setError((x as Error).message); }
    finally { setBusy(false); }
  };
  const ready = !!account.from && account.password;
  return (
    <form className={s.card} onSubmit={save}>
      <h2 className={s.cardTitle}>{t("bday.acct")}</h2>
      <p className={s.muted} style={{ margin: 0 }}>{t("bday.acct.body")}</p>
      <p style={{ margin: 0 }}>{ready ? t("bday.acct.set", { from: account.from! }) : account.from ? t("bday.acct.noPassword") : t("bday.acct.unset")}</p>
      <div className={s.row}>
        <label className={s.field} style={{ flex: "1 1 220px" }}>
          <span className={s.label}>{t("bday.acct.address")}</span>
          <input className={s.input} type="email" autoComplete="off" placeholder="name@gmail.com" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className={s.field} style={{ flex: "1 1 220px" }}>
          <span className={s.label}>{t("bday.acct.password")}</span>
          <input className={s.input} type="password" autoComplete="new-password" placeholder={account.password ? "••••••••" : "abcd efgh ijkl mnop"} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      <div className={s.row}>
        <Button kind="primary" type="submit" disabled={busy || (!password && from.trim() === (account.from ?? ""))}>{t("settings.save")}</Button>
        {ready && <Button disabled={busy} onClick={test}>{t("bday.acct.test")}</Button>}
      </div>
    </form>
  );
}
