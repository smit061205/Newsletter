// Mail from the paper's own address (the developer, 7 Dec: the MLAs' birthday mails sent from the
// newsroom with one click, never by themselves). The address is a setting; its app password (Gmail's
// 16 letters, never the account's own password) is kept in the settings file like the AI key, never
// shown or committed. A small SMTP client over TLS (port 465, or STARTTLS on 587): plain text in
// UTF-8, the subject and the sender's name encoded for Gujarati, a copy to the paper's own inbox.
import { randomUUID } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { env } from "./editorial/rewrite.ts";
import { profile } from "./profile.ts";
import type { Store } from "./store.ts";

/** The mail server of an address's provider; Gmail's for any other (a Google Workspace address). */
const SERVERS: [RegExp, string, number][] = [
  [/^(gmail|googlemail)\.com$/, "smtp.gmail.com", 465],
  [/^(yahoo\.(com|co\.in|in)|ymail\.com|rocketmail\.com)$/, "smtp.mail.yahoo.com", 465],
  [/^(outlook|hotmail|live|msn)\.(com|in|co\.in)$/, "smtp-mail.outlook.com", 587],
  [/^zoho\.in$/, "smtp.zoho.in", 465],
  [/^(zoho|zohomail)\.com$/, "smtp.zoho.com", 465],
];
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
export const isAddress = (x: string) => ADDRESS.test(x.trim());

/** The paper's mail, set up or not (the password only as whether it's there). */
export function mailAccount(store: Store): { from: string | null; password: boolean } {
  const from = store.setting<string>("mailFrom", "") || null;
  return { from, password: !!env("MAIL_PASSWORD") };
}

const word = (s: string) => {
  // (an encoded-word at most 75 letters long: the text cut by characters, never inside one)
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const out: string[] = [];
  let part = "";
  for (const ch of s) {
    if (Buffer.byteLength(part + ch) > 42) { out.push(part); part = ""; }
    part += ch;
  }
  if (part) out.push(part);
  return out.map((p) => `=?UTF-8?B?${Buffer.from(p).toString("base64")}?=`).join("\r\n ");
};

/** The message itself (exported for the test). */
export function message(from: string, name: string, to: string, subject: string, body: string): string {
  const b64 = Buffer.from(body.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n");
  return [
    `From: ${word(name)} <${from}>`,
    `To: <${to}>`,
    `Subject: ${word(subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomUUID()}@${from.split("@")[1]}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64,
  ].join("\r\n");
}

/** One SMTP conversation: the replies read a whole one at a time (a code, maybe over several lines). */
class Talk {
  private buf = "";
  private waiting: ((line: string) => void) | null = null;
  private failed: Error | null = null;
  private sock: net.Socket;
  constructor(sock: net.Socket) { this.sock = sock; this.listen(sock); }
  private listen(sock: net.Socket) {
    sock.setEncoding("utf8");
    sock.setTimeout(30_000, () => { this.fail(new Error("timeout")); sock.destroy(); });
    sock.on("data", (d: string) => { this.buf += d; this.pump(); });
    sock.on("error", (e) => this.fail(e));
    sock.on("close", () => this.fail(new Error("closed")));
  }
  private fail(e: Error) { if (!this.failed) this.failed = e; this.pump(); }
  private pump() {
    if (!this.waiting) return;
    // a reply ends on a line whose code is followed by a space ("250 OK"), not a dash ("250-SIZE")
    const lines = this.buf.split("\r\n");
    const end = lines.findIndex((l) => /^\d{3}( |$)/.test(l));
    if (end >= 0 && end < lines.length - 1) {
      const reply = lines.slice(0, end + 1).join("\n");
      this.buf = lines.slice(end + 1).join("\r\n");
      const w = this.waiting; this.waiting = null; w(reply);
    } else if (this.failed) {
      const w = this.waiting; this.waiting = null; w(`000 ${this.failed.message}`);
    }
  }
  reply(): Promise<string> { return new Promise((ok) => { this.waiting = ok; this.pump(); }); }
  async say(line: string | null, want: string): Promise<string> {
    if (line !== null) this.sock.write(line + "\r\n");
    const r = await this.reply();
    if (!r.startsWith(want)) throw Object.assign(new Error(r.split("\n").pop()!), { code: r.slice(0, 3), sent: line?.split(" ")[0] });
    return r;
  }
  /** STARTTLS: the same conversation over TLS from here on. */
  upgrade(host: string): Promise<void> {
    return new Promise((ok, bad) => {
      this.sock.removeAllListeners("data"); this.sock.removeAllListeners("close"); this.sock.removeAllListeners("error");
      const s = tls.connect({ socket: this.sock, servername: host }, () => ok());
      s.once("error", bad);
      this.sock = s; this.listen(s);
    });
  }
  end() { try { this.sock.write("QUIT\r\n"); this.sock.end(); } catch {} }
}

function connect(host: string, port: number, secure: boolean): Promise<net.Socket> {
  return new Promise((ok, bad) => {
    const s = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    s.once(secure ? "secureConnect" : "connect", () => ok(s));
    s.once("error", bad);
    s.setTimeout(30_000, () => { s.destroy(); bad(new Error("timeout")); });
  });
}

/** Send one mail from the paper's address, a copy to that address; an error in plain words. */
export async function sendMail(store: Store, mail: { to: string; subject: string; body: string }): Promise<void> {
  const { from } = mailAccount(store);
  let pass = env("MAIL_PASSWORD") ?? "";
  if (!from || !pass) throw new Error("the paper's mail isn't set up yet");
  if (!isAddress(mail.to)) throw new Error(`"${mail.to}" isn't an e-mail address`);
  const domain = from.split("@")[1].toLowerCase();
  // (a test talks to a local server, without TLS: CK_SMTP_TEST=host:port)
  const test = process.env.CK_SMTP_TEST?.split(":");
  const [host, port] = test ? [test[0], Number(test[1])] : (SERVERS.find(([re]) => re.test(domain)) ?? [null, "smtp.gmail.com", 465]).slice(1) as [string, number];
  if (host === "smtp.gmail.com") pass = pass.replace(/\s+/g, ""); // (Google shows its app passwords in fours)
  const name = profile.name.split(/\s*[(,]/)[0].trim();
  let sock: net.Socket;
  try { sock = await connect(host, port, !test && port === 465); }
  catch { throw new Error("couldn't reach the mail server: is the internet on?"); }
  const t = new Talk(sock);
  try {
    await t.say(null, "220");
    await t.say("EHLO capital-kranti", "250");
    if (!test && port !== 465) {
      await t.say("STARTTLS", "220");
      await t.upgrade(host);
      await t.say("EHLO capital-kranti", "250");
    }
    await t.say(`AUTH PLAIN ${Buffer.from(`\0${from}\0${pass}`).toString("base64")}`, "235");
    await t.say(`MAIL FROM:<${from}>`, "250");
    for (const to of [...new Set([mail.to.trim(), from])]) await t.say(`RCPT TO:<${to}>`, "25");
    await t.say("DATA", "354");
    const data = message(from, name, mail.to.trim(), mail.subject, mail.body).replace(/^\./gm, "..");
    await t.say(`${data}\r\n.`, "250");
  } catch (e) {
    const x = e as Error & { code?: string; sent?: string };
    if (x.code === "535" || x.code === "534" || x.sent === "AUTH") throw new Error("the mail didn't accept the address and app password: check them (for Gmail, an app password, not the usual one)");
    if (x.sent === "RCPT") throw new Error(`the mail server refused the address ${mail.to}`);
    if (x.code === "000") throw new Error("the mail server stopped answering: try again in a little while");
    throw new Error(`the mail server said: ${x.message}`);
  } finally { t.end(); }
}
