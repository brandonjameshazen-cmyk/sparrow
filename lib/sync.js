// Reads permit pages and reports that a person has open in their own browser and chose to send here.
// Nothing in this file visits a city website.
import { DAY, bestContact, companyKey, contactsOf } from '../public/core.js';
import { contactsFrom, email, looksLikePermits, mapColumns, normalize, phone, toDate, toNumber } from './normalize.js';
import { isTrade, parseDetail } from './accela.js';

const flat = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const iso = t => new Date(t).toISOString().slice(0, 10);
const bare = u => { try { const x = new URL(u); return x.origin.toLowerCase() + x.pathname.toLowerCase() + x.search; } catch { return null; } };
/** The part of a permit page's address that names one permit. */
export function pageKey(url) {
  let u; try { u = new URL(url); } catch { return null; }
  const p = new Map([...u.searchParams].map(([k, v]) => [k.toLowerCase(), v]));
  return p.has('capid1') ? `${u.host}|${['capid1', 'capid2', 'capid3'].map(k => p.get(k)).join('-')}`.toLowerCase() : null;
}
/** The lead a page is about. `hint` is the lead the person clicked, and only counts when the page shows that permit. */
export function leadForPage(leads, { url, text, hint }) {
  const k = pageKey(url), hit = k && leads.find(l => l.link && pageKey(l.link) === k); if (hit) return hit;
  const l = leads.find(x => x.id === hint); if (!l) return null;
  if (l.detail && !k && bare(l.link) === bare(url)) return l;
  return flat(l.no).length > 3 && flat(text).includes(flat(l.no)) ? l : null;
}

// Label and value, on one line ("Issue Date: 12/1/2026") or on two.
const LABEL = /^((?:permit|record|case|application|project|job|applied|application|submitted|issued?|opened|finaled|expiration|site|work|property|main|parcel|general|primary|total|estimated|construction|contractor|applicant|owner|contact|business|company|description|address|status|type|subtype|work ?class|valuation|value|phone|e-?mail|name|city|zip)(?: (?:permit|property|contractor|applicant|owner|business|company|contact|project|work|job|construction|full|first|last|type|class|status|number|no\.?|#|id|date|address|name|phone|e-?mail|value|valuation|cost|description|of work|on)){0,3}(?: ?#)?)\s*(?::\s*(.*)|)$/i;
const SAME = /^((?:permit|record|case|application) (?:number|no\.?|#)|(?:applied|issued?|submitted|expiration|finaled) (?:date|on)|project name|work ?class|status|main parcel|address|description|type)\s+(\S.*)$/i;
function pairs(text) {
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean), out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(LABEL);
    if (!m) { const s = lines[i].match(SAME); if (s) out.push([s[1], s[2]]); continue; }
    if (m[2]) out.push([m[1], m[2]]);
    else if (lines[i + 1] && !LABEL.test(lines[i + 1])) out.push([m[1], lines[++i]]);
  }
  return out;
}
/** People on a permit page of any city. */
export function readPermit(text) {
  const d = parseDetail(text, { toNumber, phone, email }), all = pairs(text), row = {};
  if (!d.contacts.some(c => c.phone || c.email)) {
    let who = '';
    for (const [k, v] of all) {
      const r = k.match(/contractor|applicant|owner/i)?.[0].toLowerCase(); if (r) who = r;
      const key = r ? k : who && /^(business|company|name|phone|e-?mail)/i.test(k) ? `${who} ${k}` : null;
      if (key) row[/^(contractor|applicant|owner)$/i.test(key) ? `${key} ${/\b(llc|inc|corp|co|homes|construction|builders?)\b/i.test(v) ? 'company' : 'name'}` : key] ??= v;
    }
    const more = contactsFrom(row); if (more.some(c => c.phone || c.email) || !d.contacts.length) d.contacts = more;
  }
  return d;
}
/** Every phone and email on a page with the words next to it, for the person to choose from. */
export function numbersOn(text) {
  const out = new Map(), lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/(?<![\d-])(?:\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]{0,2}\d{3}[ .-]\d{4}(?!\d)|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) {
      const e = m[0].includes('@') ? email(m[0]) : null, p = e ? null : phone(m[0]), k = e || p; if (!k || out.has(k) || /\.(png|jpe?g|gif|svg|webp)$/.test(k)) continue;
      const near = l.replace(m[0], ' ').replace(/^[\s:·|,-]*(phone|call|tel)?[\s:·|,-]*|[\s:·|,-]+$/gi, '').trim();
      out.set(k, { phone: p, email: e, near: (near.length > 5 ? near : lines.slice(Math.max(0, i - 3), i).reverse().find(x => x.length > 5 && !/\d{3}.\d{4}/.test(x)) || near).slice(0, 90) });
    }
  });
  return [...out.values()].slice(0, 8);
}

// ---------- lists of permits ----------
const DESK = /administrative|bonding|zoning|hearing|annex|licen[sc]e|registration|special event|public record|methods of compliance|occupancy only/i;
/** Rows with any city's own column names -> leads. `when` is used when a report names only its month. */
export function rowsToLeads(rows, src, when = null) {
  const out = new Map();
  if (!rows.length) return out;
  const cols = [...new Set(rows.flatMap(Object.keys))], m = mapColumns(cols), sub = cols.find(c => /^sub ?type|^work ?class/i.test(c.trim()));
  if (!m.no || !(m.type || m.desc || sub)) return out;
  if (!m.issued && !m.applied) { if (!when) return out; m.issued = 'Report month'; }
  if (sub && !m.desc) m.desc = 'What';
  for (const r of rows) {
    const x = { ...r, 'Report month': when }, kind = [m.type && r[m.type], sub && r[sub]].filter(Boolean).join(' ');
    if (sub) x.What = r[sub] || (m.type && r[m.type]);
    if (!/\d/.test(r[m.no] || '') || /total/i.test(r[m.no]) || DESK.test(kind) || isTrade({ type: (m.type && r[m.type]) || kind })) continue;
    if (when && !toDate(r[m.issued]) && !toDate(m.applied && r[m.applied])) x[m.issued ||= 'Report month'] = when;
    const l = normalize(x, m, src);
    for (const c of l?.contacts || []) if (c.role === 'contractor' && !c.company) { c.company = c.name; c.name = null; } // a contractor column holds a business
    if (l) { if (l.link !== src.home) l.detail = 'manual'; out.set(l.id, l); }
  }
  return out;
}
/** Search results shown as cards instead of a table: each "Permit number" starts a new one. */
export function cards(text) {
  const out = [];
  for (const [k, v] of pairs(text)) { if (/^(permit|record|case|application) ?(number|no\.?|#)/i.test(k)) out.push({}); if (out.length) out.at(-1)[k] ??= v; }
  return out;
}
export function readList({ tables = [], text = '' }, src) {
  const best = new Map();
  for (const t of [...tables.slice(0, 60).map(t => (Array.isArray(t) ? t : []).slice(0, 600).filter(r => r && typeof r === 'object')), cards(text)]) for (const [k, l] of rowsToLeads(t, src)) best.set(k, l);
  return [...best.values()];
}

const HEAD = /^(type|sub ?type|permit ?(#|no\.?|num(ber)?|type)|record ?(#|number|type)|address|site address|status|contractor( name)?|applicant|owner|description|valuation|value|total fees|fees|issued?( date)?|date issued|applied( date)?|application date|project name|sq\.? ?ft\.?|zip|city)$/i;
const MONTH = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[^a-z\d]{0,20}(20\d\d)/i;
export function reportMonth(s) { const m = String(s || '').match(MONTH); if (!m) return null; const t = Date.UTC(+m[2], 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 + 1, 0); return iso(Math.min(t, Date.now())); }
/** A permit report printed from a spreadsheet: find the heading line, then read each line below it by column.
 *  Wide sheets print their right-hand columns on later pages, so those are joined back on by page and height. */
export function gridRows(lines) {
  const blocks = []; let b = null, page = 0, seen = 0;
  for (const l of lines) {
    if (l.page !== page) { page = l.page; seen++; }
    const heads = l.filter(([, t]) => HEAD.test(t.trim()));
    if (heads.length >= 2 && heads.length >= l.length - 1) {
      const cols = l.map(([x, t]) => [x, t.trim()]), sig = cols.map(c => c[1]).join('|');
      b = blocks.find(x => x.sig === sig); if (!b) blocks.push(b = { sig, cols, rows: [], first: seen, headY: l.y }); continue;
    }
    if (!b || /^(total records|page \d)/i.test(l[0][1].trim())) continue;
    const r = {}; for (const [x, t] of l) { let k = b.cols[0][1]; for (const [left, name] of b.cols) if (x >= left - 4) k = name; r[k] = `${r[k] || ''} ${t}`.trim(); }
    b.rows.push({ at: `${seen - b.first}|${Math.round(l.y / 3)}`, page: seen - b.first, y: l.y, r });
  }
  const main = blocks.filter(x => x.cols.some(c => /permit ?#|permit ?n|record ?(#|n)/i.test(c[1]))), side = blocks.filter(x => !main.includes(x));
  if (main.length === 1) for (const s of side) for (const x of s.rows) { const to = main[0].rows.find(y => y.page === x.page && Math.abs(y.y - x.y) < 3); if (to) to.r = { ...x.r, ...to.r }; }
  // A sheet grouped by type prints the type once and leaves it blank below.
  const out = []; for (const x of main) { let last = {}; for (const { r } of x.rows) { const no = Object.keys(r).find(k => /permit ?#|permit ?n|record ?(#|n)/i.test(k)); if (!no) { if (out.length && x.rows.length) for (const k in r) if (!/type/i.test(k) && last[k]) last[k] += ` ${r[k]}`; continue; } for (const k of Object.keys(last)) if (/type/i.test(k)) r[k] ??= last[k]; out.push(r); last = r; } }
  return out;
}

// ---------- who still needs a phone number ----------
export const reachable = (l, crm) => !!(crm?.contact?.phone || crm?.contact?.email || contactsOf(l).some(c => c.phone || c.email));
export function applyBook(leads, book) {
  if (book && Object.keys(book).length) for (const l of leads) for (const c of l.contacts) { const b = !c.phone && !c.email && book[companyKey(c.company)]; if (b) { c.phone = b.phone; c.email = b.email; c.looked = true; } }
  return leads;
}
/** Where a click on Sync goes: the permit's own page when it may hold the contact, otherwise a search for the company. */
export function stepFor(l) {
  const onPage = /^https:/.test(l.link || '') && (l.detail === 'manual' || l.detail === 'pending' || (/\/Cap\/CapHome/i.test(l.link) && !contactsOf(l).length)), tag = `#sparrow=${encodeURIComponent(l.id)}`;
  return onPage ? { kind: 'permit', url: l.link.replace(/#.*/, '') + tag } : lookup(l);
}
export function lookup(l) {
  const b = bestContact(l);
  return { kind: 'lookup', url: `https://www.google.com/search?q=${encodeURIComponent([b?.company || b?.name || (l.planned ? l.desc : l.address), l.city, l.planned ? 'developer phone' : 'phone'].filter(Boolean).join(' '))}#sparrow=${encodeURIComponent(l.id)}` };
}
export { DAY };
