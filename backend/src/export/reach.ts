// Where everything on a design page is, read from the page's own drawing (22 Nov: the Gandhinagar
// Galax design's page headers -- page number, name, date and the rule under them -- sit 8 mm lower
// than the other papers', and the copy's stories ran over their lower half): export/fit.ts fits its
// title and footer to the copy's pages by it.
//
// The page's drawing is read as it draws: text set at its place and size, lines, boxes and photos,
// each where the page's transforms put it. What a scan can't follow (a drawing inside a drawing,
// a photo set into the text) makes it give up: null, and the design is laid as it is.
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream, type PDFPage } from "pdf-lib";

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const at = (m: M, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];

/** The page's content, as tokens: numbers, operators; strings, names, arrays and dictionaries only as markers. */
function* tokens(s: string): Generator<string | number> {
  let i = 0;
  const n = s.length;
  const space = (c: string) => c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\0";
  const delim = (c: string) => "()<>[]{}/%".includes(c);
  while (i < n) {
    const c = s[i];
    if (space(c)) { i++; continue; }
    if (c === "%") { while (i < n && s[i] !== "\n" && s[i] !== "\r") i++; continue; }
    if (c === "(") {
      const start = i;
      let depth = 0;
      for (; i < n; i++) {
        if (s[i] === "\\") { i++; continue; }
        if (s[i] === "(") depth++;
        else if (s[i] === ")" && --depth === 0) { i++; break; }
      }
      // (its length, roughly its letters: for how wide the text runs)
      yield `(str:${Math.max(0, i - start - 2)})`;
      continue;
    }
    if (c === "<" && s[i + 1] === "<") { i += 2; yield "<<"; continue; }
    if (c === ">" && s[i + 1] === ">") { i += 2; yield ">>"; continue; }
    if (c === "<") { const start = i; i = s.indexOf(">", i) + 1 || n; yield `(str:${Math.max(0, Math.floor((i - start - 2) / 2))})`; continue; }
    if (c === "[" || c === "]" || c === "{" || c === "}") { i++; yield c; continue; }
    if (c === "/") {
      let j = i + 1;
      while (j < n && !space(s[j]) && !delim(s[j])) j++;
      yield s.slice(i, j);
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !space(s[j]) && !delim(s[j])) j++;
    if (j === i) { i++; continue; }
    const w = s.slice(i, j);
    i = j;
    if (w === "ID") {
      // an inline image's data, up to its end
      const end = s.indexOf("EI", i);
      i = end < 0 ? n : end + 2;
      yield "(inline-image)";
      continue;
    }
    const v = Number(w);
    yield Number.isFinite(v) && /^[+-]?(\d|\.\d)/.test(w) ? v : w;
  }
}

type Kind = "gray" | "rgb" | "cmyk" | "tint" | "other";
/** What kind of paint a colour space `name` (from the page's resources `spaces`) holds: a tint's 0 is no ink. */
function kindOf(name: string, spaces: unknown): Kind {
  const own: Record<string, Kind> = { "/DeviceGray": "gray", "/G": "gray", "/DeviceRGB": "rgb", "/RGB": "rgb", "/DeviceCMYK": "cmyk", "/CMYK": "cmyk" };
  if (own[name]) return own[name];
  const cs = spaces instanceof PDFDict ? spaces.lookup(PDFName.of(name.slice(1))) : undefined;
  if (cs instanceof PDFName) return own[cs.toString()] ?? "other";
  if (!(cs instanceof PDFArray)) return "other";
  const family = cs.lookup(0)?.toString();
  if (family === "/Separation" || family === "/DeviceN") return "tint";
  if (family === "/CalGray") return "gray";
  if (family === "/CalRGB") return "rgb";
  if (family === "/ICCBased") {
    const icc = cs.lookup(1);
    const n = icc instanceof PDFStream ? Number(icc.dict.lookup(PDFName.of("N"))?.toString()) : NaN;
    return n === 1 ? "gray" : n === 3 ? "rgb" : n === 4 ? "cmyk" : "other";
  }
  return "other";
}
/** Whether `v` in paint `kind` is white (no ink). */
const isWhite = (kind: Kind, v: number[]) =>
  kind === "gray" ? v.length === 1 && v[0] >= 0.99
  : kind === "rgb" ? v.length === 3 && v.every((x) => x >= 0.99)
  : kind === "cmyk" ? v.length === 4 && v.every((x) => x <= 0.01)
  : kind === "tint" ? v.length > 0 && v.every((x) => x <= 0.01)
  : false;

/** A mark on a page: its top and bottom (points from the page's top), its left and right (from its left). */
export interface Mark { top: number; bottom: number; left: number; right: number; /** text: its width only reckoned */ text?: boolean }

/** Every mark on `page`; null if it can't be read. Text's width is reckoned from its letters (half its size each). */
export function marks(page: PDFPage): Mark[] | null {
  const crop = page.getCropBox();
  const topY = crop.y + crop.height;
  const contents = page.node.Contents();
  if (!contents) return [];
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => page.doc.context.lookup(r)) : [contents];
  let text = "";
  for (const st of streams) {
    if (!(st instanceof PDFRawStream)) return null;
    text += `${Buffer.from(decodePDFRawStream(st).decode()).toString("latin1")}\n`;
  }
  const xobjects = page.node.Resources()?.lookup(PDFName.of("XObject"));
  const spaces = page.node.Resources()?.lookup(PDFName.of("ColorSpace"));
  const out: Mark[] = [];
  // (points as x, y pairs on the page)
  const mark = (pts: number[], text = false) => {
    const xs = pts.filter((_, k) => k % 2 === 0), ys = pts.filter((_, k) => k % 2 === 1);
    const top = topY - Math.max(...ys), bottom = topY - Math.min(...ys);
    const left = Math.min(...xs) - crop.x, right = Math.max(...xs) - crop.x;
    if ([top, bottom, left, right].every(Number.isFinite)) out.push({ top, bottom, left, right, ...(text ? { text } : {}) });
  };
  let ctm: M = [1, 0, 0, 1, 0, 0];
  // what's painted white (or not at all) isn't seen: text in white under Aman Yatra's page header (3 Dec)
  type Paint = { kind: Kind; white: boolean };
  let fill: Paint = { kind: "gray", white: false }, stroke: Paint = { kind: "gray", white: false };
  let mode = 0; // text: 0 filled, 1 stroked, 2 both, 3 not drawn (4-7 the same, clipping too)
  const stack: { ctm: M; lw: number; fill: Paint; stroke: Paint; mode: number }[] = [];
  let lw = 1;
  const nums = () => { const v: number[] = []; for (let k = ops.length - 1; k >= 0 && typeof ops[k] === "number"; k--) v.unshift(ops[k] as number); return v; };
  const seen = (how: "fill" | "stroke" | "both") => (how === "fill" ? !fill.white : how === "stroke" ? !stroke.white : !fill.white || !stroke.white);
  const textSeen = () => (mode % 4 === 3 ? false : seen(mode % 4 === 0 ? "fill" : mode % 4 === 1 ? "stroke" : "both"));
  let path: number[] = [];
  let tm: M = [1, 0, 0, 1, 0, 0], tlm: M = [1, 0, 0, 1, 0, 0];
  let size = 0, leading = 0, rise = 0;
  const ops: (number | string)[] = [];
  const num = (k: number) => Number(ops[ops.length - k]);
  const textMark = (letters: number) => {
    // the glyphs' height from the text's own size: a little above the cap height, the descenders below;
    // their width about half the size a letter
    const m = mul([size, 0, 0, size, 0, rise], mul(tm, ctm));
    const w = 0.5 * letters;
    if (textSeen()) mark([...at(m, 0, -0.3), ...at(m, 0, 1), ...at(m, w, -0.3), ...at(m, w, 1)], true);
  };
  const lettersOf = (t: string | number | undefined) => (typeof t === "string" && t.startsWith("(str:") ? Number(t.slice(5, -1)) || 0 : 0);
  let depth = 0; // inside an array or dictionary: its parts aren't operands
  let inArray = 0; // the letters of the strings in the array being read (a TJ's)
  for (const t of tokens(text)) {
    if (t === "[" || t === "<<") { depth++; if (depth === 1) { ops.push("(group)"); inArray = 0; } continue; }
    if (t === "]" || t === ">>") { depth = Math.max(0, depth - 1); continue; }
    if (depth) { inArray += lettersOf(t); continue; }
    if (typeof t === "number" || t.startsWith("/") || t.startsWith("(")) { ops.push(t); continue; }
    switch (t) {
      case "q": stack.push({ ctm, lw, fill, stroke, mode }); break;
      case "Q": { const s = stack.pop(); if (s) ({ ctm, lw, fill, stroke, mode } = s); break; }
      case "g": fill = { kind: "gray", white: isWhite("gray", nums()) }; break;
      case "G": stroke = { kind: "gray", white: isWhite("gray", nums()) }; break;
      case "rg": fill = { kind: "rgb", white: isWhite("rgb", nums()) }; break;
      case "RG": stroke = { kind: "rgb", white: isWhite("rgb", nums()) }; break;
      case "k": fill = { kind: "cmyk", white: isWhite("cmyk", nums()) }; break;
      case "K": stroke = { kind: "cmyk", white: isWhite("cmyk", nums()) }; break;
      // (a colour space starts black, or at its full tint)
      case "cs": fill = { kind: kindOf(String(ops[ops.length - 1]), spaces), white: false }; break;
      case "CS": stroke = { kind: kindOf(String(ops[ops.length - 1]), spaces), white: false }; break;
      case "sc": case "scn": fill = { ...fill, white: isWhite(fill.kind, nums()) }; break;
      case "SC": case "SCN": stroke = { ...stroke, white: isWhite(stroke.kind, nums()) }; break;
      case "Tr": mode = num(1); break;
      case "cm": ctm = mul([num(6), num(5), num(4), num(3), num(2), num(1)], ctm); break;
      case "w": lw = num(1); break;
      case "m": case "l": path.push(...at(ctm, num(2), num(1))); break;
      case "c": path.push(...at(ctm, num(6), num(5)), ...at(ctm, num(4), num(3)), ...at(ctm, num(2), num(1))); break;
      case "v": case "y": path.push(...at(ctm, num(4), num(3)), ...at(ctm, num(2), num(1))); break;
      case "re": {
        const [x, y, w, h] = [num(4), num(3), num(2), num(1)];
        path.push(...at(ctm, x, y), ...at(ctm, x + w, y), ...at(ctm, x, y + h), ...at(ctm, x + w, y + h));
        break;
      }
      case "S": case "s": case "f": case "F": case "f*": case "B": case "B*": case "b": case "b*": {
        if (path.length) {
          const xs = path.filter((_, k) => k % 2 === 0), ys = path.filter((_, k) => k % 2 === 1);
          // a stroke is as thick as its pen, half each side
          const filled = t === "f" || t === "F" || t === "f*", stroked = t === "S" || t === "s";
          const half = filled ? 0 : (lw * Math.hypot(ctm[2], ctm[3])) / 2;
          if (seen(filled ? "fill" : stroked ? "stroke" : "both")) mark([Math.min(...xs) - half, Math.min(...ys) - half, Math.max(...xs) + half, Math.max(...ys) + half]);
        }
        path = [];
        break;
      }
      case "n": case "W": case "W*": if (t === "n") path = []; break;
      case "BT": tm = [1, 0, 0, 1, 0, 0]; tlm = tm; break;
      case "Tf": size = num(1); break;
      case "TL": leading = num(1); break;
      case "Ts": rise = num(1); break;
      case "Tm": tm = [num(6), num(5), num(4), num(3), num(2), num(1)]; tlm = tm; break;
      case "Td": tlm = mul([1, 0, 0, 1, num(2), num(1)], tlm); tm = tlm; break;
      case "TD": leading = -num(1); tlm = mul([1, 0, 0, 1, num(2), num(1)], tlm); tm = tlm; break;
      case "T*": tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm; break;
      case "Tj": textMark(lettersOf(ops[ops.length - 1])); break;
      case "TJ": textMark(inArray); break;
      case "'": case '"': tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm; textMark(lettersOf(ops[ops.length - 1])); break;
      case "Do": {
        const name = ops[ops.length - 1];
        const x = typeof name === "string" && xobjects instanceof PDFDict ? xobjects.lookup(PDFName.of(name.slice(1))) : null;
        const sub = x instanceof PDFStream ? x.dict.get(PDFName.of("Subtype"))?.toString() : null;
        // a photo fills its unit square; a drawing inside the drawing isn't followed
        if (sub !== "/Image") return null;
        mark([...at(ctm, 0, 0), ...at(ctm, 0, 1), ...at(ctm, 1, 0), ...at(ctm, 1, 1)]);
        break;
      }
      case "BI": case "(inline-image)": return null;
      case "sh": return null;
      default: break;
    }
    ops.length = 0;
  }
  return out;
}
