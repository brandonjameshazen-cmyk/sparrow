// Reads permit pages and reports that a person has open in their own browser and chose to send here.
// Nothing in this file visits a city website.
import { companyKey, isPerson } from '../public/core.js';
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
  if (!hint) { // a permit the person picked from the city's own list or map: it has to name exactly one permit
    const t = flat(text), all = leads.filter(x => flat(x.no).length > 5 && t.includes(flat(x.no))); return all.length === 1 ? all[0] : null;
  }
  const l = leads.find(x => x.id === hint); if (!l) return null;
  if (l.detail && !k && bare(l.link) === bare(url)) return l;
  // Cities write the same street differently, so the house number next to the street's own name is enough.
  const [, house, street] = String(l.address || '').match(/^(\d{2,})\s+(?:[NSEW]\.?\s+|north |south |east |west )?([a-z0-9]{3,})/i) || [];
  if (house && new RegExp(`\\b${house}\\b[^\\n\\d]{0,8}\\b${street}\\b`, 'i').test(text)) return l;
  const t = flat(text); return (flat(l.no).length > 3 && t.includes(flat(l.no))) || (flat(l.address).length > 7 && t.includes(flat(l.address))) ? l : null;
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
// A list of contacts, as a table or as cards: type, company, first name, last name.
const ROLE = [['applicant', /applicant/i], ['contractor', /contractor|builder|professional/i], ['owner', /owner/i], ['architect', /architect|engineer|designer/i]];
function contactList(text, tables) {
  const rows = [], pick = (r, re) => { const k = Object.keys(r).find(k => re.test(k.trim())); return k && String(r[k]).trim() || null; };
  for (const t of tables.slice(0, 60)) for (const r of (Array.isArray(t) ? t : []).slice(0, 50)) if (r && typeof r === 'object') rows.push(r);
  let c = null; const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^((?:contact )?type|company(?: name)?|business name|first name|last name|full name|phone(?: number)?|e-?mail)\s*(?::\s*(.*))?$/i); if (!m) continue;
    const v = m[2] || lines[i + 1] || ''; if (/type$/i.test(m[1])) rows.push(c = { type: v }); else if (c) c[m[1]] ??= v;
  }
  return rows.map(r => {
    const type = pick(r, /^(contact )?(type|role)$/i), role = type && ROLE.find(([, re]) => re.test(type))?.[0]; if (!role) return null;
    const name = pick(r, /^(full |contact )?name$/i) || [pick(r, /^first ?name$/i), pick(r, /^last ?name$/i)].filter(Boolean).join(' ') || null;
    return { role, name, company: pick(r, /^(company|business)/i), phone: phone(pick(r, /phone/i)), email: email(pick(r, /mail/i) || '') };
  }).filter(c => c && (c.name || c.company));
}
// Whatever stands beside or right under the word "Applicant", for pages laid out in a way not seen before.
const STOP = /^(contractor|owner|property|licensed|project|description|permit|parcel|address|site|status|fees?|inspections?|documents?|attachments?|date|type|valuation|architect|engineer|subdivision|zoning|submitted|issued|work)\b/i;
const NOT_NAME = /^(phone|e-?mail|address|city|state|zip|mailing|cell|mobile|fax|licen[sc]e|number|not |view|no |none|united states)\b|,?\s(id|idaho)$/i;
function nearApplicant(text) {
  const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(?:primary |permit )?applicant(?:'s)?(?: (?:information|info|details|contact|full))*(?: name)?\s*[:#-]?\s*(.*)$/i); if (!m || /^(is|must|shall|to|can|may|will|signature|portal|login)\b/i.test(m[1])) continue;
    const near = [m[1]].filter(Boolean); for (let j = i + 1; j < lines.length && near.length < 12 && !STOP.test(lines[j]); j++) near.push(lines[j]);
    const said = near.map(s => s.replace(/^(?:(?:full |contact |first |last |applicant )?name|company|business)\s*:?\s*/i, '').trim()), all = near.join('\n');
    const name = said.find(n => isPerson({ name: n }) && !NOT_NAME.test(n)) || null, company = said.find(s => s !== name && /\b(llc|inc|corp|homes|construction|builders?|company|group|services)\b/i.test(s)) || null;
    if (name || company) return { role: 'applicant', name, company, phone: phone(all.match(/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}/)?.[0]), email: email(all) };
  }
  return null;
}
/** One permit's own page as a single row, for a permit that is not in Sparrow yet. */
export function pageLead(text, src) { const row = {}; for (const [k, v] of pairs(text)) row[k] ??= v; return [...rowsToLeads([row], src).values()][0] || null; }
/** People on a permit page of any city. Some cities call the person who applied the primary contact. */
export function readPermit(text, tables = []) {
  const d = readPeople(text, tables), has = x => x.contacts.some(c => c.role === 'applicant'); if (has(d) && d.contacts.some(c => c.role === 'applicant' && isPerson(c))) return d;
  const MAIN = /^(\s*)(?:(?:primary|main|project|permit) contact(?: person)?|contact person|contact(?= name\b)|(?:submitted|applied|requested) by)(?![a-z])/i, said = s => String(s).replace(MAIN, '$1Applicant');
  const lines = text.split('\n'), rows = tables.map(t => Array.isArray(t) ? t.map(r => r && typeof r === 'object' ? Object.fromEntries(Object.entries(r).map(([k, v]) => [said(k), said(v)])) : r) : t);
  if (!lines.some(l => MAIN.test(l)) && JSON.stringify(rows) === JSON.stringify(tables)) return d;
  const e = readPeople(lines.map(said).join('\n'), rows);
  // A one-row table with the person in a column of their own.
  if (!e.contacts.some(isPerson)) for (const t of rows) if (Array.isArray(t) && t.length === 1) { const v = Object.entries(t[0]).find(([k, v]) => /^applicant( name)?$/i.test(k.trim()) && v); if (v) { e.contacts = [{ role: 'applicant', name: v[1], company: null, phone: null, email: null }, ...e.contacts.filter(c => c.role !== 'applicant')]; for (const c of e.contacts) if (c.name && !c.company && !isPerson(c)) { c.company = c.name; c.name = null; } } }
  if (!has(e)) return d; const firm = d.contacts.find(c => c.role === 'contractor' && c.company);
  if (firm && !e.contacts.some(c => c.role === 'contractor')) e.contacts.push({ ...firm, name: null, phone: null, email: null }); // its phone may really be the contact's
  return e;
}
function readPeople(text, tables) {
  const d = parseDetail(text, { toNumber, phone, email }), all = pairs(text), row = {}, st = text.match(/(?:^|\n)\s*(?:(?:Record|Permit|Application)\s+)?Status\s*:\s*\n?\s*([A-Za-z][A-Za-z ]{2,40})\s*(?:\n|$)/i)?.[1].trim(); if (st) d.status = st;
  if (!d.contacts.some(c => c.phone || c.email)) {
    let who = '';
    for (const [k, v] of all) {
      const r = k.match(/contractor|applicant|owner/i)?.[0].toLowerCase(); if (r) who = r;
      const key = r ? k : who && /^(business|company|name|phone|e-?mail)/i.test(k) ? `${who} ${k}` : null;
      if (key) row[/^(contractor|applicant|owner)$/i.test(key) ? `${key} ${/\b(llc|inc|corp|co|homes|construction|builders?)\b/i.test(v) ? 'company' : 'name'}` : key] ??= v;
    }
    const more = contactsFrom(row), listed = contactList(text, tables); if (listed.length) d.contacts = listed; else if (more.some(c => c.phone || c.email) || !d.contacts.length) d.contacts = more;
  }
  if (!d.contacts.some(c => c.role === 'applicant' && isPerson(c))) {
    const a = nearApplicant(text); if (a) { const was = d.contacts.find(c => c.role === 'applicant'); if (was) Object.assign(was, { name: a.name || was.name, company: was.company || a.company, phone: was.phone || a.phone, email: was.email || a.email }); else d.contacts.unshift(a); }
  }
  for (const c of d.contacts) if (c.name && !c.company && !isPerson(c)) { c.company = c.name; c.name = null; } // a business in the name line
  return d;
}
// ---------- lists of permits ----------
const DESK = /administrative|bonding|zoning|hearing|annex|licen[sc]e|registration|special event|public record|methods of compliance|occupancy only/i;
/** Rows with any city's own column names -> leads. `when` is used when a report names only its month. */
export function rowsToLeads(rows, src, when = null) {
  const out = new Map();
  if (!rows.length) return out;
  const cols = [...new Set(rows.flatMap(Object.keys))], m = mapColumns(cols), sub = cols.find(c => /^sub ?type|^work ?class/i.test(c.trim()));
  if (!m.no || !(m.type || m.desc || sub)) return out;
  if (!m.issued && !m.applied) m.applied = cols.find(c => /^date$/i.test(c.trim())); // a search on filing dates just says "Date"
  if (!m.issued && !m.applied) { if (!when) return out; m.issued = 'Report month'; }
  if (sub && !m.desc) m.desc = 'What';
  for (const r of rows) {
    const x = { ...r, 'Report month': when }, kind = [m.type && r[m.type], sub && r[sub]].filter(Boolean).join(' ');
    if (sub) x.What = r[sub] || (m.type && r[m.type]);
    if (!/\d/.test(r[m.no] || '') || /total/i.test(r[m.no]) || DESK.test(kind) || (src.only && !new RegExp(src.only, 'i').test(kind)) || isTrade({ type: (m.type && r[m.type]) || kind })) continue;
    if (when && !toDate(r[m.issued]) && !toDate(m.applied && r[m.applied])) x[m.issued ||= 'Report month'] = when;
    if (m.desc && x[m.desc]) x[m.desc] = x[m.desc].replace(/\bNEW SFD\b/i, 'New home'); // single family dwelling
    const l = normalize(x, m, src);
    for (const c of l?.contacts || []) if (c.role === 'contractor' && !c.company) { // a contractor column holds a business, in Caldwell with the person who deals with the permit after it
      const [, firm, who] = c.name.replace(/ -[. -]*(?=\s|$)/g, ' -').match(/^(.+?) -\s*([^-]*(?:-[^ ].*)?)$/) || [, c.name, ''], name = who.replace(/\b(license:?\s*)?[A-Z]{2,4}-?[A-Z]?-?\d{2,}\b.*|\b\d{4,}\b.*|\bRME\b|\bBusiness Owner\b.*/g, '').trim();
      c.company = firm.trim(); c.name = isPerson({ name }) && companyKey(name) !== companyKey(firm) ? name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s'-])([a-z])/g, m => m.toUpperCase()) : name : null;
    }
    if (l) { if (l.link !== src.home) l.detail = 'manual'; if (/^(home ?owner|owner)$/i.test(l.contacts[0]?.company || '')) l.contacts.shift(); out.set(l.id, l); }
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

const HEAD = /^(type|sub ?type|permit ?(#|no\.?|num(ber)?|type)|record ?(#|number|type)|address|site address|status|contractor( name)?|applicant|owner|description|valuation|value|total fees|fees|issued?( date)?|date issued|applied( date)?|application date|project name|sq\.? ?ft\.?|square footage|structure type|# of units|zip|city)$/i;
const MONTH = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[^a-z\d]{0,20}(20\d\d)/i;
export function reportMonth(s) { const m = String(s || '').match(MONTH); if (!m) return null; const t = Date.UTC(+m[2], 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase()) / 3 + 1, 0); return iso(Math.min(t, Date.now())); }
/** A permit report printed from a spreadsheet: find the heading line, then read each line below it by column.
 *  Wide sheets print their right-hand columns on later pages, so those are joined back on by page and height. */
export function gridRows(lines) {
  const tops = new Map(); for (const l of lines) if (!tops.has(l.page)) tops.set(l.page, l); // a wide sheet can put one column alone on a page
  const blocks = []; let b = null, page = 0, seen = 0;
  for (const l of lines) {
    if (l.page !== page) { page = l.page; seen++; }
    const heads = l.filter(([, t]) => HEAD.test(t.trim()));
    if ((heads.length >= 2 && heads.length >= l.length - 1) || (heads.length === 1 && l.length === 1 && l === tops.get(l.page) && !/^(issued|status|city)$/i.test(l[0][1].trim()))) {
      const cols = l.map(([x, t]) => [x, t.trim()]), sig = cols.map(c => c[1]).join('|');
      b = blocks.find(x => x.sig === sig); if (!b) blocks.push(b = { sig, cols, rows: [], first: seen, headY: l.y }); continue;
    }
    if (!b || /^(total records|page \d)/i.test(l[0][1].trim())) continue;
    const r = {}; for (const [x, t] of l) { let k = b.cols[0][1]; for (const [left, name] of b.cols) if (x >= left - 4) k = name; r[k] = `${r[k] || ''} ${t}`.trim(); }
    // Two numbers printed close together arrive as one piece: the fee and then the date.
    const day = b.cols.map(c => c[1]).find(k => /^issued?( date)?$|^date issued$/i.test(k)); if (day && !r[day]) for (const k in r) { const m = r[k].match(/^([\d.,$]+) (\d{1,2}\/\d{1,2}\/\d{4})$/); if (m) { r[k] = m[1]; r[day] = m[2]; } }
    b.rows.push({ at: `${seen - b.first}|${Math.round(l.y / 3)}`, page: seen - b.first, y: l.y, r });
  }
  const main = blocks.filter(x => x.cols.some(c => /permit ?#|permit ?n|record ?(#|n)/i.test(c[1]))), side = blocks.filter(x => !main.includes(x));
  if (main.length === 1) for (const s of side) for (const x of s.rows) { const to = main[0].rows.find(y => y.page === x.page && Math.abs(y.y - x.y) < 3); if (to) to.r = { ...x.r, ...to.r }; }
  // A sheet grouped by type prints the type once and leaves it blank below.
  const out = []; for (const x of main) { let last = {}; for (const { r } of x.rows) { const no = Object.keys(r).find(k => /permit ?#|permit ?n|record ?(#|n)/i.test(k)); if (Object.values(r).some(v => /^total records/i.test(v))) continue; if (!no) { if (out.length && x.rows.length) for (const k in r) if (!/type/i.test(k) && last[k]) last[k] += ` ${r[k]}`; continue; } for (const k of Object.keys(last)) if (/type/i.test(k)) r[k] ??= last[k]; out.push(r); last = r; } }
  return out;
}

// ---------- where to find the person ----------
export function applyBook(leads, book) {
  if (book && Object.keys(book).length) for (const l of leads) for (const c of l.contacts) { const b = !c.phone && !c.email && book[companyKey(c.company)]; if (b) { c.phone = b.phone; c.email = b.email; c.looked = true; } }
  return leads;
}
/** The government page for a lead: its own permit page when the address is known, otherwise the permit search of the office that issued it. */
export function govPage(l, sources) {
  const src = sources.find(s => s.id === l.source), own = sources.find(s => s.kind !== 'arcgis' && s.city && s.city === l.city && s.state === 'ID' && (s.site || s.search));
  // The county map and the list of planned developments cover many cities. Their leads go to the city's own page, never to the county's.
  if (src?.county && !own) return null;
  if ((src?.county || src?.plans) && own?.site) return { url: own.site, exact: false, sheet: !!own.sheet, city: own.city, pdf: !!own.pdf, cross: true };
  const at = src?.search && !src.county ? src : sources.find(s => s.search && s.city && s.city === l.city && s.state === 'ID') || src, link = /^https:/.test(l.link || '') ? l.link : null;
  // Cities that put their permits in reports: Sync always goes to that city's report page, and the report holds all there is.
  if (at?.sheet) return { url: at.site, exact: false, sheet: true, city: at.city, pdf: !!at.pdf, own: at === src };
  if (link && (pageKey(link) || l.detail === 'manual' || l.detail === 'pending') && !/CapHome/i.test(link)) return { url: link, exact: true };
  const url = at?.search || link || at?.home; if (!url) return null;
  return { url: url.replace('{no}', encodeURIComponent(l.no || '')), search: url.replace('{no}', ''), exact: false, noPhones: !!src?.noPhones };
}
/** A permit list on screen gives each permit's own address, so the next click on any of them goes straight there. */
export function linksOnPage(tables, leads) {
  const by = new Map(), out = []; for (const l of leads) for (const k of [flat(l.no), flat(l.address)]) if (k.length > 3) by.has(k) ? by.set(k, null) : by.set(k, l);
  for (const t of tables.slice(0, 60)) for (const r of (Array.isArray(t) ? t : []).slice(0, 600)) {
    if (!r || typeof r !== 'object' || !/^https:/.test(r.link || '')) continue;
    const cells = Object.entries(r).filter(([k]) => k !== 'link'), no = cells.find(([k]) => /permit|record|case|number|#/i.test(k)), ad = cells.find(([k]) => /address/i.test(k));
    const l = (no && by.get(flat(no[1]))) || (ad && by.get(flat(String(ad[1]).split(/[,\n]/)[0]))); if (l) out.push([l, r.link]);
  }
  return out;
}
