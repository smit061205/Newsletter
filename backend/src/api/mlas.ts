// The MLAs' birthdays (editorial/birthdays.ts): the list brought in, their photos (found on Wikipedia or
// added by the editor), the birthdays coming up with a mail ready for each, and a day's birthdays (the
// Copies screen asks whether to print the card). Always the paper's own list, whatever paper the newsroom is on.
import { titleDateOf } from "../build.ts";
import { birthdayMail, birthdaysOn, clearPhoto, findPhoto, importMlas, mlaList, setPhoto, upcoming } from "../editorial/birthdays.ts";
import { isAddress, mailAccount, sendMail } from "../mail.ts";
import { indiaNow, readJson, send, type Ctx } from "./http.ts";
import { setEnv } from "./settings.ts";
import { currentJob } from "../pipeline.ts";
import { copiesNow } from "./runs.ts";

/** The birthday mails sent: "id|birthday" -> when (an MLA's mail for one birthday, sent once unless asked again). */
const MAILED = "mlaMailed";

export async function mlaRoutes(c: Ctx) {
  const { store, req, res, url, parts, log, startJob, later } = c;
  if (parts[0] !== "api" || parts[1] !== "mlas") return false;
  const today = indiaNow().day;
  // the list, and the birthdays of the next two weeks from tonight's paper's date, each with its mail
  if (req.method === "GET" && !parts[2]) {
    const paperDate = titleDateOf(store, today);
    const at = store.setting<{ at: string } | null>("mlas", null)?.at ?? null;
    const mailed = store.setting<Record<string, string>>(MAILED, {});
    const coming = upcoming(store, paperDate, 15).map((b) => ({ ...b, mail: birthdayMail(b.mla), sent: mailed[`${b.mla.id}|${b.date}`] ?? null }));
    return send(res, 200, { at, paperDate, mlas: mlaList(store), upcoming: coming, account: mailAccount(store), print: store.setting("birthdayCard", true) });
  }
  // the card in the day's paper, on or off (10 Dec); tonight's paper, if made, is laid out again with or without it
  if (req.method === "POST" && parts[2] === "print") {
    const body = (await readJson(req)) as { on?: boolean };
    store.putSetting("birthdayCard", !!body.on);
    log(`  birthday card in the paper: ${body.on ? "on" : "off"}`);
    if (!store.latestIssue(today)) return send(res, 200, { print: !!body.on });
    if (currentJob() || copiesNow?.()) { later(today); return send(res, 202, { print: !!body.on, rebuilding: "after the run that's going" }); }
    return startJob(res, today, "build");
  }
  // the paper's mail: its address and app password (kept in the settings file, never sent back)
  if (req.method === "POST" && parts[2] === "account") {
    const body = (await readJson(req)) as { from?: string; password?: string };
    if (body.from !== undefined) {
      if (body.from.trim() && !isAddress(body.from)) return send(res, 400, { error: "that isn't an e-mail address" });
      store.putSetting("mailFrom", body.from.trim().toLowerCase());
    }
    if (body.password?.trim()) await setEnv("MAIL_PASSWORD", body.password.trim());
    return send(res, 200, mailAccount(store));
  }
  // a test mail to the paper's own address: the address and password work
  if (req.method === "POST" && parts[2] === "account-test") {
    const { from } = mailAccount(store);
    try {
      await sendMail(store, { to: from ?? "", subject: "કેપિટલ ક્રાંતિ: અજમાયશી મેલ",
        body: "નમસ્કાર,\n\nઆ અજમાયશી મેલ કેપિટલ ક્રાંતિના ન્યૂઝરૂમ પરથી આવ્યો છે. ધારાસભ્યોને જન્મદિવસના શુભેચ્છા મેલ હવે ન્યૂઝરૂમમાંથી મોકલી શકાશે.\n" });
      log(`  mail: a test mail sent to ${from}`);
      return send(res, 200, { ok: true });
    } catch (e) { return send(res, 400, { error: (e as Error).message }); }
  }
  // a day's birthdays: the date the paper of `date` carries
  if (req.method === "GET" && parts[2] === "day") {
    const date = url.searchParams.get("date") ?? today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: "the date is YYYY-MM-DD" });
    return send(res, 200, birthdaysOn(store, titleDateOf(store, date)));
  }
  if (req.method === "POST" && parts[2] === "import") {
    const body = (await readJson(req)) as { csv?: string };
    if (!body.csv?.trim()) return send(res, 400, { error: "the list is empty" });
    try { return send(res, 200, importMlas(store, body.csv)); }
    catch (e) { return send(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
  }
  const id = parts[2] ? decodeURIComponent(parts[2]) : "";
  if (!id || !mlaList(store).some((x) => x.id === id)) return send(res, 404, { error: "no such MLA" });
  // a photo the editor adds, or takes out
  if (parts[3] === "photo" && req.method === "POST") {
    const body = (await readJson(req)) as { base64?: string };
    const bytes = body.base64 ? Buffer.from(body.base64.replace(/^data:[^,]*,/, ""), "base64") : null;
    const isImage = !!bytes && ((bytes[0] === 0xff && bytes[1] === 0xd8) || (bytes[0] === 0x89 && bytes[1] === 0x50));
    if (!bytes || !isImage) return send(res, 400, { error: "the photo is a JPEG or PNG" });
    return send(res, 200, await setPhoto(store, id, new Uint8Array(bytes)));
  }
  if (parts[3] === "photo" && req.method === "DELETE") return send(res, 200, clearPhoto(store, id));
  // the birthday mail, as the editor read (and maybe changed) it, sent from the paper's mail
  if (parts[3] === "send" && req.method === "POST") {
    const body = (await readJson(req)) as { date?: string; to?: string; subject?: string; text?: string };
    if (!body.to || !body.subject?.trim() || !body.text?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "")) return send(res, 400, { error: "the mail needs its address, subject and letter" });
    try { await sendMail(store, { to: body.to, subject: body.subject.trim(), body: body.text }); }
    catch (e) { return send(res, 400, { error: (e as Error).message }); }
    const at = new Date().toISOString();
    store.putSetting(MAILED, { ...store.setting<Record<string, string>>(MAILED, {}), [`${id}|${body.date}`]: at });
    log(`  mail: the birthday mail to ${id} sent to ${body.to}`);
    return send(res, 200, { sent: at });
  }
  // looked for on Wikipedia again, now
  if (parts[3] === "find" && req.method === "POST") return send(res, 200, await findPhoto(store, id, today, log, true));
  return send(res, 404, { error: "not found" });
}
