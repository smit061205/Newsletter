// The companies the paper follows (editorial/companies.ts; 10 Dec): the list as the editor keeps it, changed on
// the Companies screen (added, taken out, "high" or "normal", their news page), or back to the paper's own list.
import { DEFAULT_COMPANIES, companies, companyLimits, type Company } from "../editorial/companies.ts";
import { readJson, send, type Ctx } from "./http.ts";

const clean = (x: unknown): Company | null => {
  const c = x as Partial<Company>;
  const gu = String(c.gu ?? "").trim(), name = String(c.name ?? "").trim();
  if (!gu && !name) return null;
  const site = String(c.site ?? "").trim();
  return {
    id: String(c.id ?? "").trim() || `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    gu: gu || name, name: name || gu, level: c.level === "high" ? "high" : "normal",
    also: (Array.isArray(c.also) ? c.also : []).map((a) => String(a).trim()).filter(Boolean).slice(0, 20),
    site: /^https?:\/\/\S+$/.test(site) ? site : "",
  };
};

export async function companyRoutes(c: Ctx) {
  const { store, req, res, parts } = c;
  if (parts[0] !== "api" || parts[1] !== "companies") return false;
  if (req.method === "GET") {
    // (the logos found so far, by company, and whether they print: ingest/logos.ts, 12 Dec)
    const { keptLogo } = await import("../ingest/logos.ts");
    const list = companies(store);
    const logos = Object.fromEntries(list.flatMap((x) => { const l = keptLogo(store, x); return l ? [[x.id, l.url]] : []; }));
    const ownLogos = list.filter((x) => keptLogo(store, x)?.own).map((x) => x.id);
    return send(res, 200, { companies: list, own: !!store.setting("companies", null), limits: companyLimits(store), logos, ownLogos, logosOn: store.setting("companyLogos", true) });
  }
  if (req.method === "POST" && parts[2] === "logos") {
    const body = (await readJson(req)) as { on?: unknown };
    store.putSetting("companyLogos", body.on !== false);
    return send(res, 200, { logosOn: store.setting("companyLogos", true) });
  }
  // how much of their news: the stories a day and those the 4-page paper always prints (kept within bounds: companyLimits)
  // the editor's own logo for a company (12 Dec), or taken out
  if (parts[2] && parts[3] === "logo") {
    const id = decodeURIComponent(parts[2]);
    if (!companies(store).some((x) => x.id === id)) return send(res, 404, { error: "no such company" });
    const { setOwnLogo, clearOwnLogo, keptLogo } = await import("../ingest/logos.ts");
    const now = () => { const x = companies(store).find((y) => y.id === id)!; return { url: keptLogo(store, x)?.url ?? null, own: !!keptLogo(store, x)?.own }; };
    if (req.method === "DELETE") { clearOwnLogo(store, id); return send(res, 200, now()); }
    if (req.method === "POST") {
      const body = (await readJson(req)) as { base64?: string };
      const bytes = body.base64 ? Buffer.from(body.base64.replace(/^data:[^,]*,/, ""), "base64") : null;
      const isImage = !!bytes && ((bytes[0] === 0xff && bytes[1] === 0xd8) || (bytes[0] === 0x89 && bytes[1] === 0x50));
      if (!bytes || !isImage) return send(res, 400, { error: "the logo is a JPEG or PNG" });
      try { await setOwnLogo(store, id, new Uint8Array(bytes)); return send(res, 200, now()); }
      catch (e) { return send(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
    }
  }
  if (req.method === "POST" && parts[2] === "limits") {
    const body = (await readJson(req)) as { perDay?: unknown; kept?: unknown };
    store.putSetting("companyLimits", { perDay: Number(body.perDay), kept: Number(body.kept) });
    return send(res, 200, { limits: companyLimits(store) });
  }
  if (req.method === "POST" && parts[2] === "reset") { store.putSetting("companies", null); return send(res, 200, { companies: DEFAULT_COMPANIES, own: false }); }
  if (req.method === "POST") {
    const body = (await readJson(req)) as { companies?: unknown[] };
    if (!Array.isArray(body.companies)) return send(res, 400, { error: "the list is missing" });
    const list = body.companies.map(clean).filter((x): x is Company => !!x).slice(0, 500);
    store.putSetting("companies", list);
    return send(res, 200, { companies: list, own: true });
  }
  return send(res, 405, { error: "GET or POST" });
}
