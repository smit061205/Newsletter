// The companies the paper follows (10 Dec, the developer: "add 100 companies in tracking like reliance and
// other big companies of india and gujarat and put them in priority. give me power to change that also"):
// news naming one is written first and placed higher, on every page and in the copies, the business page
// leading with it; "high" ones above "normal" ones. Their news comes from the feeds the paper already reads
// and from each company's own news page, where its robots rules allow it (ingest/companies.ts).
// The editor changes the list on the Companies screen (settings "companies"); until then, this one.
import type { Store } from "../store.ts";

export interface Company {
  id: string;
  /** as the paper prints it */
  gu: string;
  /** in English */
  name: string;
  /** other ways it's written (English or Gujarati): a brand, a short name */
  also?: string[];
  level: "high" | "normal";
  /** its own news page (press releases), read where its robots rules allow it */
  site?: string;
}

type Row = [id: string, name: string, gu: string, level: "h" | "n", also?: string[]];
// (Gujarat's own and India's biggest: "high"; the rest "normal")
const ROWS: Row[] = [
  // Gujarat's own
  ["reliance", "Reliance Industries", "રિલાયન્સ", "h", ["Reliance", "RIL", "Jio", "જિયો", "Reliance Retail"]],
  ["adani", "Adani Group", "અદાણી", "h", ["Adani", "Adani Ports", "Adani Green", "Adani Power", "Adani Enterprises", "APSEZ"]],
  ["amul", "Amul (GCMMF)", "અમૂલ", "h", ["Amul", "GCMMF", "Gujarat Cooperative Milk", "ગુજરાત કો-ઓપરેટિવ મિલ્ક"]],
  ["torrent", "Torrent Group", "ટોરેન્ટ", "h", ["Torrent Power", "Torrent Pharma", "Torrent Pharmaceuticals"]],
  ["zydus", "Zydus Lifesciences", "ઝાયડસ", "h", ["Zydus", "Cadila Healthcare"]],
  ["nirma", "Nirma", "નિરમા", "h", ["Nirma"]],
  ["intas", "Intas Pharmaceuticals", "ઇન્ટાસ", "n", ["Intas"]],
  ["cadila", "Cadila Pharmaceuticals", "કેડિલા ફાર્મા", "n", ["Cadila Pharmaceuticals", "Cadila Pharma"]],
  ["alembic", "Alembic Pharmaceuticals", "એલેમ્બિક", "n", ["Alembic"]],
  ["sunpharma", "Sun Pharma", "સન ફાર્મા", "h", ["Sun Pharma", "Sun Pharmaceutical"]],
  ["gsfc", "GSFC", "જીએસએફસી", "h", ["GSFC", "Gujarat State Fertilizers", "ગુજરાત સ્ટેટ ફર્ટિલાઇઝર્સ"]],
  ["gnfc", "GNFC", "જીએનએફસી", "h", ["GNFC", "Gujarat Narmada Valley Fertilizers"]],
  ["gacl", "GACL", "જીએસીએલ", "n", ["GACL", "Gujarat Alkalies"]],
  ["gmdc", "GMDC", "જીએમડીસી", "n", ["GMDC", "Gujarat Mineral Development"]],
  ["gspc", "Gujarat Gas / GSPC", "ગુજરાત ગેસ", "h", ["Gujarat Gas", "GSPC", "GSPL", "Gujarat State Petronet"]],
  ["gipcl", "GIPCL", "જીઆઈપીસીએલ", "n", ["GIPCL", "Gujarat Industries Power"]],
  ["guvnl", "GUVNL", "જીયુવીએનએલ", "h", ["GUVNL", "Gujarat Urja Vikas", "ગુજરાત ઊર્જા વિકાસ"]],
  ["gift", "GIFT City", "ગિફ્ટ સિટી", "h", ["GIFT City", "GIFT IFSC", "ગિફ્ટ સિટીમાં"]],
  ["welspun", "Welspun", "વેલસ્પન", "n", ["Welspun"]],
  ["arvind", "Arvind Ltd", "અરવિંદ લિમિટેડ", "n", ["Arvind Limited", "Arvind Ltd", "Arvind Fashions", "અરવિંદ મિલ્સ"]],
  ["atul", "Atul Ltd", "અતુલ લિમિટેડ", "n", ["Atul Limited", "Atul Ltd"]],
  ["deepak", "Deepak Nitrite", "દીપક નાઇટ્રાઇટ", "n", ["Deepak Nitrite", "Deepak Fertilisers"]],
  ["aarti", "Aarti Industries", "આરતી ઇન્ડસ્ટ્રીઝ", "n", ["Aarti Industries"]],
  ["astral", "Astral", "એસ્ટ્રલ", "n", ["Astral Ltd", "Astral Pipes"]],
  ["vadilal", "Vadilal", "વાડીલાલ", "n", ["Vadilal"]],
  ["havmor", "Havmor", "હેવમોર", "n", ["Havmor"]],
  ["wagh-bakri", "Wagh Bakri Tea", "વાઘ બકરી", "n", ["Wagh Bakri"]],
  ["rasna", "Rasna", "રસના", "n", ["Rasna"]],
  ["balaji", "Balaji Wafers", "બાલાજી વેફર્સ", "n", ["Balaji Wafers"]],
  ["gopal", "Gopal Snacks", "ગોપાલ સ્નેક્સ", "n", ["Gopal Snacks", "ગોપાલ નમકીન"]],
  ["banas", "Banas Dairy", "બનાસ ડેરી", "h", ["Banas Dairy"]],
  ["sabar", "Sabar Dairy", "સાબર ડેરી", "n", ["Sabar Dairy"]],
  ["sumul", "Sumul Dairy", "સુમુલ ડેરી", "n", ["Sumul"]],
  ["amns", "AM/NS India", "એએમ/એનએસ ઇન્ડિયા", "h", ["AM/NS", "ArcelorMittal Nippon Steel", "આર્સેલરમિત્તલ નિપ્પોન સ્ટીલ", "AMNS"]],
  ["nayara", "Nayara Energy", "નયારા એનર્જી", "n", ["Nayara"]],
  ["essar", "Essar", "એસ્સાર", "n", ["Essar"]],
  ["ratnamani", "Ratnamani Metals", "રત્નમણિ", "n", ["Ratnamani"]],
  ["elecon", "Elecon Engineering", "એલેકોન", "n", ["Elecon"]],
  ["suzlon", "Suzlon Energy", "સુઝલોન", "n", ["Suzlon"]],
  ["waaree", "Waaree Energies", "વારી એનર્જીઝ", "n", ["Waaree"]],
  ["micron", "Micron (Sanand)", "માઇક્રોન", "h", ["Micron Technology", "Micron's"]],
  ["tata-electronics", "Tata Electronics (Dholera)", "ટાટા ઇલેક્ટ્રોનિક્સ", "h", ["Tata Electronics"]],
  ["maruti", "Maruti Suzuki", "મારુતિ સુઝુકી", "h", ["Maruti Suzuki", "Maruti", "Suzuki Motor Gujarat", "મારુતિ"]],
  ["gujarat-fluoro", "Gujarat Fluorochemicals", "ગુજરાત ફ્લોરોકેમિકલ્સ", "n", ["Gujarat Fluorochemicals", "GFCL", "INOX"]],
  ["cera", "Cera Sanitaryware", "સેરા", "n", ["Cera Sanitaryware"]],
  ["kiri", "Kiri Industries", "કિરી ઇન્ડસ્ટ્રીઝ", "n", ["Kiri Industries"]],
  ["meghmani", "Meghmani", "મેઘમણિ", "n", ["Meghmani"]],
  ["jyoti-cnc", "Jyoti CNC", "જ્યોતિ સીએનસી", "n", ["Jyoti CNC"]],
  ["shaily", "Shaily Engineering", "શૈલી એન્જિનિયરિંગ", "n", ["Shaily"]],
  ["rajoo", "Rajoo Engineers", "રાજુ એન્જિનિયર્સ", "n", ["Rajoo Engineers"]],
  // India's biggest
  ["tata", "Tata Group", "ટાટા", "h", ["Tata Sons", "Tata Motors", "Tata Steel", "Tata Power", "Tata Consumer", "TCS", "Tata Consultancy", "ટીસીએસ"]],
  ["infosys", "Infosys", "ઇન્ફોસિસ", "h", ["Infosys"]],
  ["wipro", "Wipro", "વિપ્રો", "n", ["Wipro"]],
  ["hcl", "HCLTech", "એચસીએલ", "n", ["HCLTech", "HCL Technologies"]],
  ["techm", "Tech Mahindra", "ટેક મહિન્દ્રા", "n", ["Tech Mahindra"]],
  ["mahindra", "Mahindra & Mahindra", "મહિન્દ્રા", "h", ["Mahindra & Mahindra", "M&M", "Mahindra Group"]],
  ["hdfc", "HDFC Bank", "એચડીએફસી", "h", ["HDFC Bank", "HDFC"]],
  ["icici", "ICICI Bank", "આઈસીઆઈસીઆઈ", "h", ["ICICI Bank", "ICICI"]],
  ["sbi", "State Bank of India", "સ્ટેટ બેંક ઓફ ઇન્ડિયા", "h", ["State Bank of India", "SBI", "એસબીઆઈ"]],
  ["kotak", "Kotak Mahindra Bank", "કોટક મહિન્દ્રા", "n", ["Kotak Mahindra", "Kotak Bank"]],
  ["axis", "Axis Bank", "એક્સિસ બેંક", "n", ["Axis Bank"]],
  ["bob", "Bank of Baroda", "બેંક ઓફ બરોડા", "h", ["Bank of Baroda"]],
  ["lic", "LIC", "એલઆઈસી", "h", ["Life Insurance Corporation", "LIC"]],
  ["bajaj", "Bajaj Group", "બજાજ", "n", ["Bajaj Finance", "Bajaj Auto", "Bajaj Finserv"]],
  ["lnt", "Larsen & Toubro", "એલ એન્ડ ટી", "h", ["Larsen & Toubro", "L&T", "લાર્સન એન્ડ ટુબ્રો"]],
  ["itc", "ITC", "આઈટીસી", "n", ["ITC Ltd", "ITC Limited"]],
  ["hul", "Hindustan Unilever", "હિન્દુસ્તાન યુનિલિવર", "n", ["Hindustan Unilever", "HUL"]],
  ["airtel", "Bharti Airtel", "એરટેલ", "h", ["Bharti Airtel", "Airtel"]],
  ["vi", "Vodafone Idea", "વોડાફોન આઈડિયા", "n", ["Vodafone Idea"]],
  ["ongc", "ONGC", "ઓએનજીસી", "h", ["ONGC", "Oil and Natural Gas Corporation"]],
  ["ioc", "Indian Oil", "ઇન્ડિયન ઓઇલ", "h", ["Indian Oil", "IOCL", "IndianOil"]],
  ["bpcl", "BPCL", "બીપીસીએલ", "n", ["BPCL", "Bharat Petroleum"]],
  ["hpcl", "HPCL", "એચપીસીએલ", "n", ["HPCL", "Hindustan Petroleum"]],
  ["gail", "GAIL", "ગેઇલ", "n", ["GAIL"]],
  ["ntpc", "NTPC", "એનટીપીસી", "h", ["NTPC"]],
  ["powergrid", "Power Grid", "પાવર ગ્રીડ", "n", ["Power Grid Corporation", "POWERGRID"]],
  ["coal-india", "Coal India", "કોલ ઇન્ડિયા", "n", ["Coal India"]],
  ["bhel", "BHEL", "બીએચઈએલ", "n", ["BHEL", "Bharat Heavy Electricals"]],
  ["hal", "HAL", "એચએએલ", "n", ["Hindustan Aeronautics", "HAL"]],
  ["bel", "BEL", "બીઈએલ", "n", ["Bharat Electronics"]],
  ["jsw", "JSW Group", "જેએસડબલ્યુ", "n", ["JSW Steel", "JSW Energy", "JSW"]],
  ["hindalco", "Hindalco", "હિંડાલ્કો", "n", ["Hindalco", "Aditya Birla", "આદિત્ય બિરલા"]],
  ["ultratech", "UltraTech Cement", "અલ્ટ્રાટેક", "n", ["UltraTech"]],
  ["ambuja", "Ambuja Cements", "અંબુજા સિમેન્ટ", "n", ["Ambuja Cements", "ACC Ltd"]],
  ["vedanta", "Vedanta", "વેદાંતા", "n", ["Vedanta", "Hindustan Zinc"]],
  ["asian-paints", "Asian Paints", "એશિયન પેઇન્ટ્સ", "n", ["Asian Paints"]],
  ["godrej", "Godrej", "ગોદરેજ", "n", ["Godrej"]],
  ["titan", "Titan", "ટાઇટન", "n", ["Titan Company", "Tanishq"]],
  ["dmart", "DMart", "ડીમાર્ટ", "n", ["DMart", "Avenue Supermarts"]],
  ["nestle", "Nestle India", "નેસ્લે", "n", ["Nestle India", "Nestlé India"]],
  ["britannia", "Britannia", "બ્રિટાનિયા", "n", ["Britannia"]],
  ["dabur", "Dabur", "ડાબર", "n", ["Dabur"]],
  ["cipla", "Cipla", "સિપ્લા", "n", ["Cipla"]],
  ["drreddy", "Dr. Reddy's", "ડૉ. રેડ્ડીઝ", "n", ["Dr. Reddy's", "Dr Reddy's"]],
  ["lupin", "Lupin", "લ્યુપિન", "n", ["Lupin"]],
  ["apollo", "Apollo Hospitals", "એપોલો હોસ્પિટલ", "n", ["Apollo Hospitals"]],
  ["indigo", "IndiGo", "ઇન્ડિગો", "n", ["IndiGo", "InterGlobe Aviation"]],
  ["air-india", "Air India", "એર ઇન્ડિયા", "n", ["Air India"]],
  ["hero", "Hero MotoCorp", "હીરો મોટોકોર્પ", "n", ["Hero MotoCorp"]],
  ["hyundai", "Hyundai Motor India", "હ્યુન્ડાઇ", "n", ["Hyundai Motor India", "Hyundai India"]],
  ["ola", "Ola Electric", "ઓલા ઇલેક્ટ્રિક", "n", ["Ola Electric"]],
  ["zomato", "Zomato (Eternal)", "ઝોમેટો", "n", ["Zomato", "Eternal Ltd", "Blinkit"]],
  ["swiggy", "Swiggy", "સ્વિગી", "n", ["Swiggy"]],
  ["paytm", "Paytm", "પેટીએમ", "n", ["Paytm", "One97"]],
  ["siemens", "Siemens India", "સિમેન્સ", "n", ["Siemens Ltd", "Siemens India"]],
  ["abb", "ABB India", "એબીબી", "n", ["ABB India"]],
  ["jio-financial", "Jio Financial Services", "જિયો ફાઇનાન્શિયલ", "n", ["Jio Financial"]],
];

// Their own news pages (10 Dec): each one read by the paper's own reader before it went in -- its robots rules
// allow programs, it lists news and a story from it gives text. Left out: the sites that refuse programs (Amul,
// Elecon, GMDC by their robots rules; Apollo, Dr. Reddy's, Torrent turn them away), pages drawn by scripts in a
// browser (Wipro, Tata, Cipla, Maruti and others) and companies without a news page. Their news still comes from the feeds.
const SITES: Record<string, string> = {
  "adani": "https://www.adani.com/newsroom",
  "air-india": "https://www.airindia.com/in/en/newsroom/press-release.html",
  "airtel": "https://www.airtel.in/press-release",
  "alembic": "https://alembicpharmaceuticals.com/media",
  "arvind": "https://www.arvind.com/media-releases",
  "astral": "https://www.astralltd.com/feed",
  "axis": "https://www.axisbank.com/about-us/press-releases",
  "bhel": "https://www.bhel.com/press-release",
  "bob": "https://www.bankofbaroda.in/media/press-releases",
  "bpcl": "https://www.bharatpetroleum.in/media/press-releases.aspx",
  "cadila": "https://www.cadilapharma.com/media",
  "cera": "https://www.cera-india.com/media-coverage-and-press-release",
  "coal-india": "https://www.coalindia.in/news-media/",
  "dabur": "https://www.dabur.com/news",
  "gacl": "https://www.gacl.com/feed",
  "gail": "https://www.gailonline.com/PressRelease.html",
  "gipcl": "https://www.gipcl.com/press-releases",
  "godrej": "https://www.godrejindustries.com/media",
  "gsfc": "https://www.gsfclimited.com/gsfc-media-release",
  "hero": "https://www.heromotocorp.com/en-in/company/newsroom/press-release-news-and-media.html",
  "hindalco": "https://www.hindalco.com/media/press-releases",
  "hpcl": "https://www.hindustanpetroleum.com/pressreleases",
  "hul": "https://www.hul.co.in/news/press-releases/",
  "hyundai": "https://www.hyundai.com/in/en/hyundai-story/media-center",
  "icici": "https://www.icicibank.com/about-us/news",
  "indigo": "https://www.goindigo.in/press-releases.html",
  "infosys": "https://www.infosys.com/newsroom/press-releases.html",
  "intas": "https://www.intaspharma.com/media",
  "itc": "https://www.itcportal.com/media-centre/press-releases.aspx",
  "jsw": "https://www.jsw.in/newsroom",
  "jyoti-cnc": "https://www.jyoti.co.in/feed",
  "lic": "https://licindia.in/press-release",
  "lupin": "https://www.lupin.com/media/press-releases/",
  "mahindra": "https://www.mahindra.com/news-room/press-release",
  "nestle": "https://www.nestle.in/media/pressreleases",
  "ntpc": "https://ntpc.co.in/media/press-releases",
  "ola": "https://www.olaelectric.com/newsroom",
  "ongc": "https://ongcindia.com/web/eng/media/press-release",
  "paytm": "https://paytm.com/blog/",
  "rajoo": "https://www.rajoo.com/media-and-press.html",
  "reliance": "https://www.ril.com/news-media/press-releases",
  "shaily": "https://www.shaily.com/news",
  "sunpharma": "https://sunpharma.com/media/press-releases/",
  "suzlon": "https://www.suzlon.com/media/press/press-releases",
  "tata-electronics": "https://www.tataelectronics.com/newsroom",
  "techm": "https://www.techmahindra.com/insights/news",
  "vi": "https://www.myvi.in/media/press-releases",
};

export const DEFAULT_COMPANIES: Company[] = ROWS.map(([id, name, gu, level, also]) => ({ id, name, gu, level: level === "h" ? "high" : "normal", ...(also?.length ? { also } : {}), ...(SITES[id] ? { site: SITES[id] } : {}) }));

/** The companies the paper follows: the editor's list (the Companies screen), else the one above. */
export function companies(store: Pick<Store, "setting">): Company[] {
  const saved = store.setting<Company[] | null>("companies", null);
  if (!saved) return DEFAULT_COMPANIES;
  // (a list saved before the news pages were added gets the paper's own for a company that never had one;
  // one the editor cleared is kept as "": api/companies.ts)
  return saved.map((c) => c.site === undefined && SITES[c.id] ? { ...c, site: SITES[c.id] } : c);
}

/** How much of their news (11 Dec, the developer: "give me power for setting custom news number limit"), on the
 * Companies screen: the stories written a day at most, and how many of them the day's 4-page paper always prints. */
export interface CompanyLimits { perDay: number; kept: number }
export const DEFAULT_LIMITS: CompanyLimits = { perDay: 25, kept: 3 };
/** (a day writes 60 at most, the cost; the 4-page paper keeps 8 at most, its room for the day's other news) */
export const LIMITS_MOST: CompanyLimits = { perDay: 60, kept: 8 };
export function companyLimits(store: Pick<Store, "setting">): CompanyLimits {
  const got = store.setting<Partial<CompanyLimits> | null>("companyLimits", null) ?? {};
  const one = (k: keyof CompanyLimits) => {
    const n = Math.round(Number(got[k] ?? DEFAULT_LIMITS[k]));
    return Number.isFinite(n) ? Math.max(0, Math.min(LIMITS_MOST[k], n)) : DEFAULT_LIMITS[k];
  };
  return { perDay: one("perDay"), kept: one("kept") };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cache = new WeakMap<Company[], { re: RegExp; of: Map<string, Company> }[]>();
/** Each company's names as one test: English ones as written, whole words (a name is a proper noun:
 * "Reliance", not "reliance on imports"), Gujarati ones as written (a case ending may follow). */
function testsOf(list: Company[]) {
  const got = cache.get(list);
  if (got) return got;
  const tests = list.map((c) => {
    const names = [c.name, c.gu, ...(c.also ?? [])].map((n) => n.trim()).filter((n) => n.length >= 2);
    const parts = names.map((n) => /[A-Za-z]/.test(n) ? `(?<![A-Za-z])${escape(n)}(?![A-Za-z])` : `(?<![\\u0A80-\\u0AFF])${escape(n)}(?![\\u0ACD])`);
    return { re: new RegExp(parts.join("|"), "gu"), of: new Map([[c.id, c]]) };
  });
  cache.set(list, tests);
  return tests;
}

/** The followed company a text is about (its headline and first lines), the "high" ones first: null if none. */
export function companyIn(text: string, list: Company[]): Company | null {
  // each company's places in the text; one found only inside another's longer name isn't about it (14 Dec:
  // "Kotak Mahindra Bank" printed Mahindra & Mahindra's logo)
  const found = testsOf(list).map((t) => ({ c: [...t.of.values()][0], at: [...text.matchAll(t.re)].map((m) => [m.index!, m.index! + m[0].length] as const) }))
    .filter((f) => f.at.length);
  const all = found.flatMap((f) => f.at.map((a) => ({ c: f.c, a })));
  const own = found.filter((f) => f.at.some(([x, y]) => !all.some((o) => o.c !== f.c && o.a[0] <= x && o.a[1] >= y && o.a[1] - o.a[0] > y - x)));
  return own.find((f) => f.c.level === "high")?.c ?? own[0]?.c ?? null;
}

/** The text a story or report is judged by: its headline and sub-heading, and its first lines. */
export const aboutText = (x: { headline: string; deck?: string; subhead?: string; body?: string; bodies?: { long: string } }) =>
  `${x.headline} ${x.deck ?? x.subhead ?? ""} ${(x.bodies?.long ?? x.body ?? "").slice(0, 400)}`;
