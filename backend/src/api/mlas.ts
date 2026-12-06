// The MLAs' birthdays (editorial/birthdays.ts): the list brought in, their photos (found on Wikipedia or
// added by the editor), the birthdays coming up with a mail ready for each, and a day's birthdays (the
// Copies screen asks whether to print the card). Always the paper's own list, whatever paper the newsroom is on.
import { titleDateOf } from "../build.ts";
import { birthdayMail, birthdaysOn, clearPhoto, findPhoto, importMlas, mlaList, setPhoto, upcoming } from "../editorial/birthdays.ts";
import { indiaNow, readJson, send, type Ctx } from "./http.ts";

export async function mlaRoutes(c: Ctx) {
  const { store, req, res, url, parts, log } = c;
  if (parts[0] !== "api" || parts[1] !== "mlas") return false;
  const today = indiaNow().day;
  // the list, and the birthdays of the next two weeks from tonight's paper's date, each with its mail
  if (req.method === "GET" && !parts[2]) {
    const paperDate = titleDateOf(store, today);
    const at = store.setting<{ at: string } | null>("mlas", null)?.at ?? null;
    const coming = upcoming(store, paperDate, 15).map((b) => ({ ...b, mail: birthdayMail(b.mla) }));
    return send(res, 200, { at, paperDate, mlas: mlaList(store), upcoming: coming });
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
  // looked for on Wikipedia again, now
  if (parts[3] === "find" && req.method === "POST") return send(res, 200, await findPhoto(store, id, today, log, true));
  return send(res, 404, { error: "not found" });
}
