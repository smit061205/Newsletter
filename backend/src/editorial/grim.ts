// News too grim to stand beside the MLAs' birthday card (the developer, 7 Dec: "keep crime stories away
// from the card"; the trial paper had put it beside a pregnant woman's murder): crime, deaths, accidents,
// violence and the like, known by the words of its headline, sub-heading and kicker (the body may name
// the police in passing). Such a story goes on any page but the card's (layout/engine.ts, layout/fill.ts).
// The card prints only in Gujarati papers, so the words are Gujarati.
import type { Story } from "../store.ts";

/** Words that are grim however they go on ("હત્યા", "હત્યાના", "હત્યારો"): each distinct enough
 * that no everyday word begins with it. */
const BEGINS = [
  "હત્યા", "આત્મહત્યા", "આપઘાત", "ખૂન", "મર્ડર", "દુષ્કર્મ", "બળાત્કાર", "પોક્સો", "અપહરણ", "લૂંટ",
  "છેતરપિંડી", "ઠગાઈ", "ઉચાપત", "કૌભાંડ", "લાંચ", "એસીબી", "ગોળીબાર", "ફાયરિંગ", "વિસ્ફોટ", "બ્લાસ્ટ",
  "આતંક", "હિંસા", "હિંસક", "હુલ્લડ", "હુમલ", "મારામારી", "છરી", "ચાકુ", "મૃતદેહ", "મૃતક", "મૃત્યુ", "લાશ",
  "અકસ્માત", "દુર્ઘટના", "ઘાયલ", "ઈજાગ્રસ્ત", "ડૂબી", "ડૂબવા", "ડૂબતાં", "ડૂબતા", "ડૂબેલ", "ફાંસી",
  "ધરપકડ", "અટકાયત", "દરોડ", "ઝડપાય", "ઝડપાઈ", "આરોપી", "ગુના", "ગુનો", "ગુનેગાર", "ચોરી", "દાણચોરી", "તસ્કર",
  "ડ્રગ્સ", "ગાંજા", "ગાંજો", "દારૂ", "જુગાર", "નિધન", "અવસાન", "શહીદ", "પીડિત",
];
/** Short words that are grim only as themselves or with a case ending: "આગ" (fire) but not "આગળ"
 * (ahead) or "આગામી" (coming), "મોત" (death) but not "મોતી" (a pearl), "કેદ" but not "કેદાર". */
const ALONE = ["આગ", "મોત", "ચોર", "ઠગ", "જેલ", "સજા", "કેદ", "કેદી", "શોક"];
/** Grim as a phrase: "જીવ ગુમાવ્યો" (lost their life). */
const PHRASES = ["જીવ ગુમાવ"];
const ENDINGS = ["", "ના", "ની", "નો", "નું", "નાં", "માં", "થી", "ને", "એ", "ે", "ો", "ોએ", "ોના", "ોની", "ોનો", "ોને", "ોમાં", "ોથી",
                 "ઓ", "ઓએ", "ઓના", "ઓની", "ઓનો", "ઓને", "ઓમાં", "ઓથી"];

/** The story is crime, a death, an accident or the like: kept off the birthday card's page. */
export function grim(s: Pick<Story, "headline" | "deck" | "kicker">): boolean {
  const text = `${s.kicker ?? ""} ${s.headline ?? ""} ${s.deck ?? ""}`.replace(/[\u200b-\u200d\u2060\ufeff]/g, "");
  if (PHRASES.some((p) => text.includes(p))) return true;
  const words = text.split(/[\s,.;:!?'"“”‘’()[\]{}\-–—/|…]+/u).filter(Boolean);
  return words.some((w) => BEGINS.some((b) => w.startsWith(b)) || ALONE.some((a) => ENDINGS.some((e) => w === a + e)));
}
