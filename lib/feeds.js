// Cities that post permit reports where software is allowed to read them. Checked on every scan, so nobody has to add these by hand.
import { get } from './net.js';
import { DAY, isPerson } from '../public/core.js';
import { finish, toDate, toNumber } from './normalize.js';
import { locate } from './places.js';
import { pdfLines } from './reports.js';

const flat = s => s.toLowerCase().replace(/[^a-z]/g, '');
const tidy = s => String(s || '').replace(/\s+/g, ' ').trim();
// Narrow columns split words: "Manufa" + "cture", "CONSTRUCTIO" + "N", "Re-" + "Roof". Put those back together.
const NAMES = new Set(['contractor', 'owner', 'who']);
const glue = (a, b, plain) => !a ? b : (/[a-z]{5}$/.test(a) && /^[a-z]/.test(b)) || /\w-$/.test(a) || (!plain && /[A-Z]{7}$/.test(a) && /^[A-Z]{1,2}$/.test(b)) ? a + b : tidy(`${a} ${b}`);
const title = s => tidy(s).toLowerCase().replace(/(^|[\s/-])([a-z])/g, m => m.toUpperCase()).replace(/ Sub( No\b.*)?$/, '');
const iso = t => new Date(t).toISOString().slice(0, 10);

/** Rows of a printed table. `cols` is [name, left edge]; a line for which `starts` is true begins a new row, and the lines below it continue its cells. */
function table(lines, colsOf, starts) {
  const out = []; let cols = null, cur = null;
  for (const l of lines) {
    const c = colsOf(l); if (c) { cols = c; cur = null; continue; }
    if (!cols || /^(Total Records|Page:? \d|\d{1,2}\/\d{1,2}\/\d{4}$)/.test(tidy(l.map(x => x[1]).join(' ')))) continue; // page footer
    const row = {};
    for (const [x, t] of l) { let k = cols[0][0]; for (const [name, left] of cols) if (x >= left) k = name; row[k] = tidy(`${row[k] || ''} ${t}`); }
    if (starts(row)) { out.push(cur = row); continue; }
    if (cur) for (const k in row) cur[k] = (NAMES.has(k) ? glue : (a, b) => glue(a, b, true))(cur[k], row[k]);
  }
  return out;
}
const at = (l, name) => l.find(c => c[1].trim() === name)?.[0];
const DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;

// ---------- Eagle: a weekly PDF in the city's public records library ----------
const EAGLE = 'https://lf.cityofeagle.org/WebLink', REPORTS = 149500;
export function eagleRows(lines) {
  return table(lines, l => {
    const p = at(l, 'Parcel #'), n = at(l, 'Permit'), a = l.find(x => /^Parcel( Address)?$/.test(x[1].trim()))?.[0], c = at(l, 'Contractor'), o = l.find(x => /^Owner/.test(x[1]))?.[0];
    if (p == null || a == null || c == null || o == null) return null;
    const w = re => l.find(x => re.test(x[1]))?.[0], s = at(l, 'Subdivision');
    return [['parcel', 0], ['no', n - 2], ['date', w(/^Issue/) - 2], ['pad', a - 9], ['address', a - 3], ['lot', w(/^Lot?$/) - 3], ['sub', s - 3], ['living', w(/^Liv/) - 2], ['x', w(/^B$/) - 2], ['garage', w(/^Gar/) - 2], ['y', w(/^Por/) - 2], ['contractor', c - 3], ['owner', o - 3], ['value', w(/^Value/) - 3], ['desc', w(/^Descri/) - 2], ['type', l.filter(x => /^Permit/.test(x[1])).at(-1)[0] - 3], ['use', w(/^Use/) - 3]];
  }, r => /^\d{5,}$/.test(r.no || '') && DATE.test(r.date || '')).filter(r => r.address).map(r => {
    const use = tidy(r.use).replace(/New Home- ?(Single( Family)?)?/, 'New home, single family').replace(/Existing - ?/, 'Existing ').replace(/Commer\w*( ?\w{1,4})?$/, 'commercial building'), what = tidy(r.desc), group = tidy(r.type).replace(/Residen\w*.*$/, 'Residential').replace(/Commer.*$/, 'Commercial');
    return { no: r.no, date: r.date, address: r.address.replace(/ \d+\/\d+\/\d{4}$/, ''), type: tidy(`${group} ${use}`), desc: tidy(`${use}${what.length > 3 && !/^new home$/i.test(what) && !flat(use).includes(flat(what)) ? `: ${what}` : ''}${r.sub && !/^\dN /.test(r.sub) ? `, ${title(r.sub)}` : ''}`), sqft: toNumber(r.living), value: toNumber(r.value), contractor: r.contractor, owner: r.owner };
  });
}
async function eagle(since, read) {
  const jar = {}, cookies = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), onCookies = c => { for (const x of c || []) { const m = x.match(/^([^=]+)=([^;]*)/); if (m) jar[m[1]] = m[2]; } };
  await get(`${EAGLE}/?dbid=0&repo=CityofEagle`, { cookies, onCookies, gap: 600 });
  const list = async id => { // the library only gives the first 40 names, so ask from both ends
    const all = new Map();
    for (const up of [true, false]) {
      const { text } = await get(`${EAGLE}/FolderListingService.aspx/GetFolderListing2`, { method: 'POST', gap: 600, headers: { 'content-type': 'application/json', cookie: cookies() }, body: JSON.stringify({ repoName: 'CityofEagle', folderId: id, getNewListing: true, start: 0, end: 40, sortColumn: 'Name', sortAscending: up }) });
      let d; try { d = JSON.parse(text).data; } catch { throw new Error('Eagle changed how its report library works'); }
      for (const x of d?.results || []) if (x) all.set(x.entryId, x);
      if (all.size >= (d?.totalEntries || 0)) break;
    }
    return [...all.values()];
  };
  const years = new Set([since, Date.now()].map(t => new Date(t).getFullYear())), files = [];
  for (const f of await list(REPORTS)) if (years.has(+f.name)) for (const x of await list(f.entryId)) {
    const m = x.name.match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/); if (x.extension === 'pdf' && m) files.push({ id: String(x.entryId), end: Date.UTC(+m[3], m[1] - 1, +m[2]) });
  }
  return pickNew(files, since, read, 7).map(f => ({ ...f, url: `${EAGLE}/ElectronicFile.aspx?docid=${f.id}&dbid=0&repo=CityofEagle`, opt: { headers: { cookie: cookies() }, gap: 800 } }));
}

// ---------- Kuna: a monthly PDF linked from the city's report page ----------
const KUNA = 'https://kunacity.id.gov', MONTHS = 'january february march april may june july august september october november december'.split(' ');
export function kunaFiles(html) {
  const out = new Map();
  for (const m of html.matchAll(/href="(?:https?:\/\/kunacity\.id\.gov)?(\/DocumentCenter\/View\/(\d+)[^"]*)"[^>]*>(?:\s|<[^>]+>|&nbsp;)*([A-Za-z]+)\s+(20\d\d)_BPR/g)) {
    const mo = MONTHS.indexOf(m[3].toLowerCase()); if (mo >= 0) out.set(m[2], { id: m[2], url: KUNA + m[1], end: Date.UTC(+m[4], mo + 1, 0) });
  }
  return [...out.values()];
}
const TRADE = /plumb|electric|mechanic/i;
export function kunaRows(lines) {
  const rows = table(lines, l => {
    const p = at(l, 'Permit #'), a = at(l, 'Applicant'); if (p == null || a == null) return null;
    const d = a - 119;
    return [['no', 0], ['date', 80 + d], ['who', 112 + d], ['lot', 149 + d], ['sub', 227 + d], ['parcel', 265 + d], ['address', 304 + d], ['item', 342 + d], ['kind', 381 + d], ['size', 422 + d], ['value', 490 + d], ['status', 531 + d]];
  }, r => /^\d{4,}$/.test(r.no || '') && DATE.test(r.date || ''));
  // A new house gets its own building, plumbing, electrical and mechanical permits. One address is one job.
  const jobs = new Map();
  for (const r of rows) if (r.address && !/^(Name|Address)/.test(r.address)) { const k = r.address.toLowerCase(); jobs.has(k) ? jobs.get(k).push(r) : jobs.set(k, [r]); }
  return [...jobs.values()].map(all => {
    const top = all.find(r => !TRADE.test(r.kind)) || all.at(-1), kinds = [...new Set(all.map(r => tidy(r.kind)))].filter(k => k && k !== tidy(top.kind)), home = /^resid/i.test(top.item || ''), size = Math.max(...all.map(r => toNumber(r.size?.split(' ')[0]) || 0));
    const main = /^new$/i.test(tidy(top.kind)) ? `New ${home ? 'home' : 'building'}` : `${tidy(top.item)} ${tidy(top.kind).toLowerCase()}`;
    return { no: top.no, date: top.date, pending: /pend/i.test(top.status || ''), address: top.address, type: tidy(`${top.item} ${/^new$/i.test(top.kind) ? 'new construction' : top.kind}`), desc: tidy(`${main}${kinds.length ? ` with ${kinds.join(', ').toLowerCase()}` : ''}${top.sub ? `, ${title(top.sub)}` : ''}`), sqft: size || null, value: toNumber(top.value), people: [...new Set([top, ...all].map(r => tidy(r.who)).filter(Boolean))].slice(0, 5) };
  });
}
async function kuna(since, read) {
  const { text } = await get(`${KUNA}/242/Building-Permit-Reports`), files = kunaFiles(text);
  if (!files.length) throw new Error('Kuna changed its report page');
  return pickNew(files, since, read, 31);
}

// The newest report is always read again, because cities correct them. Older ones are read once.
const pickNew = (files, since, read, span) => files.sort((a, b) => b.end - a.end).filter((f, i) => f.end >= since - span * DAY && (i === 0 || !read.includes(f.id))).slice(0, 14);

export const FEEDS = { eagle: [eagle, eagleRows], kuna: [kuna, kunaRows] };

export function feedLead(r, s) {
  const day = toDate(r.date); if (!day) return null;
  // Kuna prints who applied for each permit. The first one is for the building itself, the others are its trades.
  const human = n => isPerson({ name: n }) && !/\b(and|of|american|protection|comfort|engineered|building|plus)\b/i.test(n);
  const who = r.people ? r.people.map((n, i) => human(n) ? { role: 'applicant', name: title(n), company: null, phone: null, email: null } : { role: i ? 'contractor' : 'applicant', name: null, company: n, phone: null, email: null })
    : [r.contractor && { role: 'contractor', name: null, company: r.contractor, phone: null, email: null }, r.owner && { role: 'owner', name: null, company: r.owner, phone: null, email: null }].filter(Boolean);
  const same = c => /^(owner|homeowner|self|n\/?a|none)$/i.test(c.company);
  return finish({ no: r.no, type: r.type, desc: r.desc, status: r.pending ? 'Pending' : 'Issued', use: null, applied: r.pending ? day : null, issued: r.pending ? null : day, value: r.value >= 500 ? r.value : null, sqft: r.sqft, address: r.address, city: s.city, zip: null, contacts: who.filter(c => !same(c)), approx: true, ...locate(r.address, s), link: s.home }, s);
}

/** One of a feed city's reports, opened or picked by the person. */
export async function readFeed(bytes, s) {
  const leads = new Map(); for (const r of FEEDS[s.feed][1](await pdfLines(bytes))) { const l = feedLead(r, s); if (l) leads.set(l.id, l); }
  if (!leads.size) throw new Error(`No permits were found in this ${s.city} report`); return { src: s, city: s.city, leads: [...leads.values()] };
}
export async function scanFeed(s, since) {
  const [find, rows] = FEEDS[s.feed], read = s.read || [], out = new Map(); let newest = s.newest || null, files = 0;
  for (const f of await find(since, read)) {
    const { bytes } = await get(f.url, { ...f.opt, raw: true, max: 15e6 }), list = rows(await pdfLines(bytes));
    if (!list.length) throw new Error(`Could not read the ${s.city} report for ${iso(f.end)}`);
    for (const r of list) { const l = feedLead(r, s); if (l) { const newer = out.get(l.id); if (!newer) out.set(l.id, l); else if (l.applied) newer.applied ??= l.applied;  const d = l.issued || l.applied; if (!newest || d > newest) newest = d; } }
    if (!read.includes(f.id)) read.push(f.id); files++;
  }
  Object.assign(s, { read: read.slice(-60), newest, files });
  return [...out.values()];
}
