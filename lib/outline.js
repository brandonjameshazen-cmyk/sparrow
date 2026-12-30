// Some city reports are printed so that every letter is a drawn shape and no words are stored in the file.
// This reads such a table: rules on the page give the cells, and each shape is matched to the letter it looks like most.
import { readFileSync } from 'node:fs';
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';

const R = 4, Q = 4; // cells per unit, and samples per cell each way
const LETTERS = (() => { try { return readFileSync(new URL('../data/letters.txt', import.meta.url), 'utf8').trim().split('\n').map(l => { const [c, w, h, gw, g] = l.split(' '); return { c, w: +w, h: +h, gw: +gw, gh: g.length / gw, g: Uint8Array.from(g, x => +x) }; }); } catch { return []; } })();

/** The closed outlines of one drawn shape, as lists of points. */
export function loops(p) {
  const out = []; let cur = null, x = 0, y = 0; const to = (a, b) => { cur?.push([a, b]); x = a; y = b; };
  const curve = (f, n) => { for (let k = 1; k <= n; k++) to(...f(k / n)); };
  for (let i = 0; i < p.length;) {
    const o = p[i++];
    if (o === 0) { out.push(cur = []); to(p[i++], p[i++]); } else if (o === 1) to(p[i++], p[i++]);
    else if (o === 2) { const [a, b, c, d, e, f] = p.slice(i, i += 6), X = x, Y = y; curve(t => { const u = 1 - t; return [u * u * u * X + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * e, u * u * u * Y + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * f]; }, 4); }
    else if (o === 3) { const [a, b, e, f] = p.slice(i, i += 4), X = x, Y = y; curve(t => { const u = 1 - t; return [u * u * X + 2 * u * t * a + t * t * e, u * u * Y + 2 * u * t * b + t * t * f]; }, 4); }
  }
  return out.filter(l => l.length > 2);
}
const boxOf = ls => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const l of ls) for (const [x, y] of l) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } return [a, b, c, d]; };
/** How much of each small square a shape covers, 0 to 9. */
export function raster(ls) {
  const [x0, y0, x1, y1] = boxOf(ls), w = x1 - x0, h = y1 - y0, gw = Math.max(1, Math.ceil(w * R - .01)), gh = Math.max(1, Math.ceil(h * R - .01)), n = new Uint8Array(gw * gh);
  const segs = ls.flatMap(l => l.map((p, i) => [...p, ...l[(i + 1) % l.length]]));
  for (let j = 0; j < gh * Q; j++) {
    const Y = y0 + (j + .5) / (R * Q), xs = []; for (const [a, b, c, d] of segs) if ((b <= Y) !== (d <= Y)) xs.push([a + (Y - b) / (d - b) * (c - a), d > b ? 1 : -1]);
    xs.sort((a, b) => a[0] - b[0]); let wind = 0;
    for (let k = 0; k < xs.length - 1; k++) { wind += xs[k][1]; if (wind) for (let q = Math.max(0, Math.ceil((xs[k][0] - x0) * R * Q - .5)); q < (xs[k + 1][0] - x0) * R * Q - .5 && q < gw * Q; q++) n[(j / Q | 0) * gw + (q / Q | 0)]++; }
  }
  return { w, h, gw, gh, g: n.map(v => Math.round(v * 9 / (Q * Q))) };
}
export function distance(m, t, best = 1e9) {
  if (Math.abs(t.w - m.w) > .7 || Math.abs(t.h - m.h) > .6) return 1e9;
  const H = Math.max(t.gh, m.gh), W = Math.max(t.gw, m.gw), k = Math.sqrt(m.gw * m.gh); let s = 81 * k * ((t.w - m.w) ** 2 + (t.h - m.h) ** 2);
  for (let y = 0; y < H; y++) { for (let x = 0; x < W; x++) { const d = (y < t.gh && x < t.gw ? t.g[y * t.gw + x] : 0) - (y < m.gh && x < m.gw ? m.g[y * m.gw + x] : 0); s += d * d; } if (s > best * k) return 1e9; }
  return s / k;
}
const isRect = l => l.length <= 5 && l.every(([x, y], i) => { const [a, b] = l[(i + 1) % l.length]; return Math.abs(a - x) < .02 || Math.abs(b - y) < .02; });
/** A drawing -> [{ box, c }]. Plain strokes next to each other (I, l, dots and dashes) are drawn as one shape, so those are split first. */
export function glyphs(p, seen = new Map(), letters = LETTERS) {
  const ls = loops(p); if (!ls.length) return [];
  if (!ls.every(isRect)) {
    const box = boxOf(ls), key = ls.map(l => l.map(q => `${Math.round((q[0] - box[0]) * 50)},${Math.round((q[1] - box[1]) * 50)}`).join(' ')).join('|');
    if (!seen.has(key)) { const m = raster(ls); let c = '', best = 700; for (const t of letters) { const d = distance(m, t, best); if (d < best) { best = d; c = t.c; } } seen.set(key, c); }
    return [{ box, c: seen.get(key) }];
  }
  const parts = []; for (const l of ls.sort((a, b) => a[0][0] - b[0][0])) { const b = boxOf([l]), at = parts.find(q => q.some(o => Math.min(o[2], b[2]) - Math.max(o[0], b[0]) > .1)); at ? at.push(b) : parts.push([b]); }
  return parts.map(q => {
    const box = [Math.min(...q.map(b => b[0])), Math.min(...q.map(b => b[1])), Math.max(...q.map(b => b[2])), Math.max(...q.map(b => b[3]))], w = box[2] - box[0], h = box[3] - box[1];
    return { box, c: q.length > 1 ? (w > 1 ? '=' : Math.max(...q.map(b => b[3] - b[1])) > 1.4 ? 'i' : ':') : w > h * 1.7 ? '-' : h > 2 ? '\u0001' : h > .8 ? "'" : '.' };
  });
}
/** Capital I and small l are the same straight stroke, so the letters around it decide. */
export function strokes(word) {
  const up = c => /[A-Z&]/.test(c), low = c => /[a-z]/.test(c);
  return word.replace(/\u0001+/g, (s, at) => {
    const before = word[at - 1] || '', after = word[at + s.length] || '';
    if (low(before)) return 'l'.repeat(s.length);
    if (up(before)) return (low(after) || (!after && s.length === 2 && at === 1) ? 'l' : 'I').repeat(s.length);
    return low(after) && (s.length > 1 || /[aeiouy]/.test(after)) ? 'l'.repeat(s.length) : 'I'.repeat(s.length);
  });
}
const NAMES = ['Type', 'Subtype', 'Permit#', 'Address', 'Description', 'Structure Type', 'Status', 'Contractor', '# of Units', 'Square Footage', 'Valuation', 'Total Fees', 'Issue Date'];
/** Rows of a drawn table with the thirteen columns of Caldwell's permit report. Empty when the file is something else. */
export async function outlineRows(bytes) {
  const { OPS } = await getResolvedPDFJS(), doc = await getDocumentProxy(new Uint8Array(bytes)), out = [], seen = new Map();
  try {
    if (doc.numPages > 80) return [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), { fnArray: fn, argsArray: arg } = await page.getOperatorList(), hs = new Set(), vs = new Set(), marks = []; let t = [0, 0], dark = false;
      for (let i = 0; i < fn.length; i++) {
        const a = arg[i];
        if (fn[i] === OPS.save) t = [0, 0]; else if (fn[i] === OPS.transform && a[0] === 1) t = [a[4], a[5]];
        else if (fn[i] === OPS.setFillRGBColor) dark = /^#[0-3]/.test(a[0]);
        else if (fn[i] === OPS.constructPath) {
          const p = [...a[1][0] || []];
          if (a[0] === OPS.stroke) { if (p.length === 6) { if (Math.abs(p[2] - p[5]) < .1 && Math.abs(p[1] - p[4]) > 200) hs.add(Math.round(p[2] * 10) / 10); if (Math.abs(p[1] - p[4]) < .1 && Math.abs(p[2] - p[5]) > 20) vs.add(Math.round(p[1] * 10) / 10); } }
          else if (dark && a[2][3] - a[2][1] < 6) marks.push([p, t]);
        }
      }
      const X = [...vs].sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 3); if (X.length !== 14) { if (n === 1) return []; continue; }
      const Y = [...hs].sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 3), cells = new Map();
      let n0 = 0; for (const [p, [dx, dy]] of marks) { if (!(++n0 % 500)) await new Promise(r => setTimeout(r)); for (const { box: [a, b, c, d], c: ch } of glyphs(p, seen)) {
        const x = (a + c) / 2 + dx, y = (b + d) / 2 + dy, col = X.findIndex((v, i) => x >= v && x < X[i + 1]), row = Y.findIndex((v, i) => y >= v && y < Y[i + 1]); if (col < 0 || row < 0) continue;
        const k = `${row} ${col}`; cells.has(k) || cells.set(k, []); cells.get(k).push([a + dx, b + dy, c + dx, d + dy, ch]);
      } }
      for (let r = 0; r < Y.length - 1; r++) {
        const o = {}; for (let c = 0; c < 13; c++) { const g = cells.get(`${r} ${c}`); if (g) o[NAMES[c]] = textOf(g); }
        if (/\d/.test(o['Permit#'] || '')) out.push(o);
      }
      page.cleanup(); await new Promise(r => setTimeout(r)); // let the rest of Sparrow answer in between
    }
  } finally { await doc.loadingTask?.destroy?.(); }
  return out.filter(r => /^[A-Z]{1,4}\d\d-\d{4,}$/.test(r['Permit#'])).length > out.length * .8 ? out : [];
}
function textOf(g) {
  const lines = []; // letters stand on lines about 5.6 apart, small ones and commas sit lower
  for (const m of g.sort((a, b) => a[3] - b[3])) { const l = lines.find(l => Math.min(l.b, m[3]) - Math.max(l.t, m[1]) > -.2 && Math.abs((l.t + l.b) / 2 - (m[1] + m[3]) / 2) < 2.9); if (l) { l.g.push(m); l.t = Math.min(l.t, m[1]); l.b = Math.max(l.b, m[3]); } else lines.push({ t: m[1], b: m[3], g: [m] }); }
  return lines.sort((a, b) => a.t - b.t).map(l => { let s = '', end = null; for (const [a, top, c, , ch] of l.g.sort((a, b) => a[0] - b[0])) { if (end != null && a - end > (/\d/.test(ch) && /\d$/.test(s) ? 1.7 : 1.05)) s += ' '; s += ch === '’' && top - l.t > 1.5 ? ',' : ch; end = c; } return s.split(' ').map(strokes).join(' '); }).join(' ').replace(/ ([,.;:)])/g, '$1').replace(/''/g, '"').replace(/(^| )-?[-.]*-[-. ]*(?= |$)/g, '$1-').replace(/\s+/g, ' ').trim();
}
