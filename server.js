import http from 'node:http';
import { randomBytes, createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize as norm, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAY, SERVICES, PIPELINE, OUTCOMES, applyActivity, groupJobs, miles, applicantOf, isPerson, fillPeople, learnPeople, fillPhones, companyKey, companyKeys, learnPhones } from './public/core.js';
import { openDb } from './lib/db.js';
import { makeScanner, EVERY } from './lib/scan.js';
import { citiesNear, coverage, findCity, locate, nearestPlace, searchPlaces } from './lib/places.js';
import { sourceFromUrl, builtins } from './lib/sources.js';
import { phone, email, toNumber } from './lib/normalize.js';
import { parseDetail } from './lib/accela.js';
import { readReport } from './lib/reports.js';
import { get } from './lib/net.js';
import { downHosts, hostOf, isDown, isErrorPage, isFailedPage, recheck, sawDown } from './lib/up.js';
import { readFeed } from './lib/feeds.js';
import { applyBook, pageLead, govPage, leadForPage, linksOnPage, pageKey, readList, readPermit, reportMonth } from './lib/sync.js';
import { zip } from './lib/zip.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url)), PUB = join(ROOT, 'public');
const PORT = +(process.env.PORT || 4321), PASSWORD = process.env.SPARROW_PASSWORD || '';
const HOST = process.env.HOST || (PASSWORD ? '0.0.0.0' : '127.0.0.1');
if (!PASSWORD && !/^(127\.0\.0\.1|localhost|::1)$/.test(HOST)) {
  console.error('Set SPARROW_PASSWORD before putting Sparrow on a network. It holds your customer notes.'); process.exit(1);
}
const db = openDb(process.env.SPARROW_DB || join(ROOT, 'storage', 'sparrow.db'));
if (process.env.SPARROW_DEMO === '1') (await import('./lib/demo.js')).seed(db);

const RADII = [10, 40, 100];
const nearest = r => RADII.reduce((a, b) => Math.abs(b - r) < Math.abs(a - r) ? b : a);
const DEFAULTS = { place: { name: 'Boise, ID', lat: 43.615, lng: -116.202 }, radius: 40, service: 'dumpster', company: '', me: '', saved: [], emailSubject: '', emailBody: '' };
const settings = () => { const { every, ...s } = { ...DEFAULTS, ...db.get('settings', {}) }; s.place ||= DEFAULTS.place; s.radius = nearest(s.radius); return s; };
const scanner = makeScanner(db, settings);
for (const b of builtins()) { const was = db.sources().find(s => s.id === b.id); if (was || b.kind === 'report') db.putSource({ ...was, ...b }); } // keeps what was learned, refreshes the rest
{ const b = db.get('book'); if (b) db.set('book', Object.fromEntries(Object.entries(b).map(([k, v]) => [companyKey(k), v]))); }
if (db.get('filesFor') !== 3) { if (db.get('filesFor') !== 2) db.set('files', {}); for (const s of db.sources()) if (s.feed === 'kuna') db.putSource({ ...s, read: [] }); db.set('filesFor', 3); } // reports an older version could not read get another try
let secret = db.get('secret'); if (!secret) db.set('secret', secret = randomBytes(32).toString('hex'));
const token = () => createHmac('sha256', secret).update(createHash('sha256').update(PASSWORD).digest()).digest('hex');
const same = (a, b) => { const h = x => createHash('sha256').update(String(x)).digest(); return timingSafeEqual(h(a), h(b)); };
const authed = req => !PASSWORD || same((req.headers.cookie || '').match(/(?:^|; )sparrow=([a-f0-9]+)/)?.[1] || '', token());
let fails = [];

const bad = (m, c = 400) => Object.assign(new Error(m), { code: c });
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const day = v => { if (v == null || v === '') return null; if (!/^\d{4}-\d\d-\d\d$/.test(v) || !Number.isFinite(Date.parse(v))) throw bad('That date is not valid'); return v; };
const needLead = id => db.lead(id) || (() => { throw bad('That permit is no longer here', 404); })();

const recent = () => new Date(Date.now() - 180 * DAY).toISOString().slice(0, 10), learn = leads => db.set('phones', learnPhones(leads, db.get('phones', {})));
function keepLeads(id, leads) {
  let added = 0; const days = leads.map(l => l.issued || l.applied).sort(), src = db.sources().find(s => s.id === id), since = recent();
  // Older reports are still worth reading: the phone numbers in them carry over to the same companies' new permits.
  db.tx(() => { learn(leads); for (const l of leads) if ((l.issued || l.applied) >= since && db.saveLead(l) === 'new') added++; });
  db.putSource({ ...src, newest: [src.newest, days.at(-1)].filter(Boolean).sort().at(-1), lastAt: Date.now() });
  return { city: src.city, count: leads.length, added, from: days[0], to: days.at(-1) };
}
const fileKey = u => { try { return decodeURIComponent(new URL(u).pathname).toLowerCase(); } catch { return ''; } };
const gotFile = u => { const k = fileKey(u); if (k) db.set('files', { ...db.get('files', {}), [k]: Date.now() }); };
/** Reads the reports a city leaves open for download. Each one is only ever read once. */
async function loadReports(src, urls, max = src.batch || 40, again = false) {
  const out = { city: src.city, files: 0, count: 0, added: 0, failed: 0 }, have = db.get('files', {});
  for (const u of urls.filter(u => again || !have[fileKey(u)]).slice(0, max)) {
    let bytes; try { ({ bytes } = await get(u, { raw: true, max: 30e6, gap: src.pace || 800, tries: 1 })); } catch (e) { out.failed++; if (/answered (403|429)/.test(e.message) || e.blocked) break; continue; } // told to stop, so stop until next time
    try { const r = await importReport(bytes, { name: u, city: src.city }); out.files++; out.count += r.count; out.added += r.added; } catch { out.failed++; } // a file that is not a permit list
    gotFile(u);
  }
  return out;
}
/** The day a report runs up to, from its name. */
const fileDay = f => { const t = `${f.name} ${f.url}`, d = [...t.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d\d)/g)].at(-1); return d ? `${d[3]}-${d[1].padStart(2, '0')}-${d[2].padStart(2, '0')}` : reportMonth(t) || ''; };
/** Cities whose report page programs may open: every report of the last six months is read, each one once, without anyone pressing anything. */
const isReport = f => { const p = decodeURI(new URL(f.url).pathname), t = `${f.name} ${p.split('/').pop()}`; return /\.(pdf|csv)$|DocumentCenter\/View\//i.test(p) && /report|permit/i.test(t) && !/applic|checklist|fee|form\b|handout|guide|instruct|submittal|inspection|agenda|minutes/i.test(t); };
/** A city Sparrow has not seen before. It is remembered by how its page works: a list of files to download, or a search to go through. */
function learnSite(b) {
  const u = new URL(str(b.url, 600)); if (u.protocol !== 'https:') throw bad('The address has to start with https://');
  const [name, st] = str(b.city).split(/,\s*/), c = findCity(name || '', st || settings().place.name.match(/, ([A-Z]{2})/)?.[1] || 'ID'); if (!c) throw bad('Type the city and state, like Emmett, ID');
  if (db.sources().some(s => s.city === c.city && s.state === c.state && !s.custom && s.kind !== 'arcgis')) throw bad(`${c.city} is already set up`);
  const files = (Array.isArray(b.files) ? b.files : []).slice(0, 400).map(f => ({ url: str(f?.url, 1000), name: str(f?.name) })).filter(f => /^https:/.test(f.url)), list = b.kind ? b.kind === 'files' : files.length > 0, key = `site-${c.city}-${c.state}`.toLowerCase().replace(/[^a-z-]/g, '-');
  const s = { kind: 'report', report: key, id: key, name: `${c.city} permits`, city: c.city, state: c.state, lat: +c.lat.toFixed(4), lng: +c.lng.toFixed(4), site: u.href, search: u.href, home: u.href, hosts: [...new Set([u.host, ...files.map(f => hostOf(f.url))])].slice(0, 6), custom: true, ...(list && { pdf: true, sheet: true, open: true, days: 123, watch: u.href }) };
  db.putSource(s); if (list && process.env.SPARROW_ALLOW_LOCAL !== '1') (watching || Promise.resolve()).then(() => readKnown()).catch(() => {}); return s;
}
async function watchReports(s) {
  const { text, url } = await get(s.watch, { gap: 800 }), links = s.links && new RegExp(s.links, 'i'), since = recent(), found = new Map();
  for (const m of text.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let u; try { u = new URL(m[1].replaceAll('&amp;', '&'), url); } catch { continue; } if (u.protocol !== 'https:' || (links && !links.test(decodeURI(u.pathname)))) continue;
    const f = { url: u.href, name: m[2].replace(/<[^>]+>|&\w+;/g, ' ').replace(/\s+/g, ' ').trim() }, at = fileDay(f); if (!links && !(s.hosts.some(h => u.host === h) && isReport(f))) continue; if (at >= since) found.set(u.href, at);
  }
  if (!found.size) throw new Error(`${s.city} changed its report page`);
  const r = await loadReports(s, [...found].sort((a, b) => b[1].localeCompare(a[1])).map(f => f[0])), have = db.get('files', {}); r.behind = [...found.keys()].filter(u => !have[fileKey(u)]).length;
  if (r.failed && !r.files && !db.leads(since).some(l => l.source === s.id)) throw new Error(`${s.city}'s reports would not open`);
  return r;
}
let watching = null;
function readKnown() { return watching ||= (async () => {
  const s = settings(); for (const x of db.sources().sort((a, b) => !a.watch - !b.watch || (a.pace || 0) - (b.pace || 0))) { if (x.off || !(x.watch || (x.open && x.reports)) || miles(s.place.lat, s.place.lng, x.lat, x.lng) > s.radius) continue;
    let r = null, err = null; try { r = x.watch ? await watchReports(x) : await loadReports(x, x.reports); } catch (e) { err = String(e.message).slice(0, 200); }
    const now = db.sources().find(y => y.id === x.id); if (now && x.watch) db.putSource({ ...now, behind: r?.behind ?? now.behind ?? 0, watchError: err && Date.now() - (now.lastOk || 0) > 3 * DAY ? err : null, ...(!err && { lastAt: Date.now(), lastOk: Date.now(), count: db.leads(recent()).filter(l => l.source === x.id).length }) });
    if (r?.files || err) console.log(err ? `${x.city}: ${err}` : `${x.city}: ${r.files} reports read, ${r.added} new permits`);
  }
})().finally(() => { watching = null; }); }
async function importReport(bytes, hint) { const f = db.sources().find(s => s.kind === 'feed' && s.pdf && s.city === hint.city); if (f) { const r = await readFeed(bytes, f); return keepLeads(f.id, r.leads); }  const r = await readReport(bytes, db.sources(), hint); return keepLeads(r.src.id, r.leads); }

// ---------- syncing contacts from pages the person opens ----------
const cityFor = (host, name) => { const all = db.sources().filter(s => s.kind === 'report' || (s.pdf && s.sheet)); return all.find(s => s.city === name) || all.find(s => s.hosts?.some(h => host === h || host.endsWith('.' + h))); };
/** The cities whose permit site is not answering right now. */
const downNow = () => { const h = downHosts(); return h.map(host => { const at = db.sources().filter(s => hostOf(s.search || s.base) === host); return { host, name: at.find(s => s.city)?.city || at[0]?.name.replace(/, ID$/, '') || host, ids: at.map(s => s.id) }; }); };
const downName = url => downNow().find(d => d.host === hostOf(url))?.name;
/** The leads from a list that still need their contact, split by whether the permit's own page is known. */
function waiting(ids, skip = []) {
  const all = db.sources(), no = new Set(skip), crm = db.crm(), people = db.get('people', {}), exact = [], rest = [], groups = new Map();
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 3000)) {
    const l = db.lead(str(id)); if (!l || l.detail === 'done' || crm[l.id]?.dnc || (applicantOf(l) && l.contacts.some(c => c.phone || c.email))) continue;
    const g = govPage(l, all); if (!g || g.noPhones || g.sheet || g.cross) continue;
    // One applicant fills in every permit of the same company, so each company comes up once before any comes up twice.
    const ks = l.contacts.flatMap(c => companyKeys(c.company)); if (ks.some(k => Object.hasOwn(people, k))) continue;
    const k = ks[0] || l.id, x = groups.get(k) || { n: 0, all: [] }; groups.set(k, x); x.n++; if (no.has(l.id)) x.tried = 1; else x.all.push({ l, g, x });
  }
  const list = [...groups.values()].flatMap(x => x.all.sort((a, b) => b.g.exact - a.g.exact).map((o, i) => ({ ...o, turn: i + (x.tried || 0) })));
  for (const o of list.sort((a, b) => Math.min(a.turn, 1) - Math.min(b.turn, 1) || (b.l.stage === 'awarded') - (a.l.stage === 'awarded') || b.x.n - a.x.n)) (o.g.exact ? exact : rest).push(o);
  return { exact, rest };
}
const sync = {
  // A click on Sync: where the helper should go, and what to type into the city's search box when the permit's own page is not known yet.
  'POST /api/sync/open': async b => {
    if (b.city) { const s = cityFor('', str(b.city)); if (!s) throw bad('That city is not set up'); const site = s.site; return await isDown(site) ? { down: s.city } : { url: site, city: s.city, pdf: !!s.pdf }; }
    const l = needLead(b.leadId), g = govPage(l, db.sources()); if (!g) throw bad('No government page is known for this one');
    if (await isDown(g.url)) return { down: downName(g.url) };
    if (g.cross) return { url: g.url, exact: true, ...((g.pdf || !g.sheet) && { city: g.city, pdf: g.pdf }), sheet: g.city };
    if (g.sheet) { // everything the report says about this permit is already here, so the row is finished; the page offers any report not read yet
      if (g.own && l.detail !== 'done') { const { firstSeen, moved, ...lead } = l; db.saveLead({ ...lead, detail: 'done' }); }
      return { url: g.url, exact: true, ...(g.pdf && { city: g.city, pdf: true }), sheet: g.city, doneId: g.own ? l.id : null };
    }
    return { ...g, src: l.source, leadId: l.id, no: l.no, address: l.address };
  },
  // Working through one city: the next permit whose own page is known, or the city's permit list when none are known yet.
  'POST /api/sync/next': async b => {
    const { exact, rest } = waiting(b.ids, b.skip), x = exact[0] || rest[0]; if (!x) return { end: true };
    if (await isDown(x.g.url, true)) return { down: downName(x.g.url) };
    if (!exact.length && b.start) return { url: x.g.search, batch: true, src: x.l.source, left: rest.length };
    return { ...x.g, src: x.l.source, leadId: x.l.id, no: x.l.no, address: x.l.address, left: exact.length + rest.length };
  },
  // A city page with links to its permit reports. Says which are new, and reads the ones left open for download.
  'POST /api/sync/reports': async b => {
    const src = cityFor(hostOf(str(b.page, 2000)), b.city && str(b.city)), list = (Array.isArray(b.files) ? b.files : []).slice(0, 400).map(f => ({ url: str(f?.url, 1000), name: str(f?.name) })).filter(f => /^https:/.test(f.url) && src?.hosts?.some(h => hostOf(f.url) === h || hostOf(f.url).endsWith('.' + h)));
    if (!src?.pdf || !list.length) return { fresh: [] };
    const have = db.get('files', {}), had = u => !!have[fileKey(u)] || !!src.read?.includes(u.match(/\/View\/(\d+)/i)?.[1]), first = src.days ? new Date(Date.now() - src.days * DAY).toISOString().slice(0, 10) : '';
    const dated = list.map((f, i) => ({ ...f, i, at: fileDay(f) })).filter(f => f.at >= first).sort((a, z) => z.at.localeCompare(a.at) || a.i - z.i), fresh = dated.filter(f => !had(f.url)).slice(0, src.open ? 60 : 12), out = f => ({ url: f.url, name: f.name, at: f.at });
    if (!b.load || !src.open) return { city: src.city, open: !!src.open, days: src.days, fresh: fresh.map(out), again: src.days && src.open ? dated.map(out) : [], had: list.filter(f => had(f.url)).map(f => f.url) };
    // `again` is a report the person clicked or asked for by name, so it is read even when it was read before.
    const want = b.again ? list : b.since ? fresh.filter(f => f.at >= str(b.since, 10)) : fresh, r = await loadReports(src, want.map(f => f.url), 8, b.again === true), have2 = db.get('files', {}); return { ...r, left: want.filter(f => !have2[fileKey(f.url)]).length, list: r };
  },
  // The page behind the toolbar button: a city Sparrow knows, or a new one it can learn.
  'POST /api/sync/site': async b => {
    const url = str(b.url, 600), known = cityFor(hostOf(url)); if (b.add) { const s = learnSite({ ...b, city: str(b.add) }); return { city: s.city, pdf: !!s.pdf, learned: true }; }
    if (known) return { city: known.city, pdf: !!known.pdf }; if (db.sources().some(s => hostOf(s.search || s.base) === hostOf(url))) return { known: true };
    const p = settings().place, flat = s => s.toLowerCase().replace(/[^a-z]/g, ''), t = flat(`${str(b.title)} ${hostOf(url)}`), have = new Set(db.sources().map(s => s.city));
    return { fresh: true, guess: citiesNear(p.lat, p.lng, 100).filter(c => !have.has(c.city) && c.city.length > 3 && t.includes(flat(c.city))).slice(0, 2).map(c => `${c.city}, ${c.state}`) };
  },
  'POST /api/sync/recheck': async () => { await recheck(); return { down: downNow() }; },
  // The page now on the person's screen. Anything that does not match a permit here is ignored.
  'POST /api/sync/capture': async b => {
    const r = await capture(b); if (!Array.isArray(b.ids) || (r.list && !r.fresh?.length)) return r;
    if (r.fresh) b.ids = [...b.ids, ...r.fresh];
    const w = waiting(b.ids, [...(b.skip || []), r.leadId || b.leadId]); return { ...r, exact: w.exact.length, left: w.exact.length + w.rest.length };
  },
};
/** Addresses that belong to one permit, not to a list. */
const ownPage = u => /\/permits?\/\d+\/\d+|#\/permit\/|[?&](permit|record|case)_?id=/i.test(u);
const onSite = (l, url, all) => { const h = hostOf(url); return hostOf(govPage(l, all)?.url) === h || !!all.find(s => s.id === l.source)?.hosts?.some(x => h === x || h.endsWith('.' + x)); };
async function capture(b) {
    const url = str(b.url, 2000), text = String(b.text || '').slice(0, 400000), tables = Array.isArray(b.tables) ? b.tables : [], out = { linked: 0 };
    if (isErrorPage(text)) { sawDown(url); const n = downName(url); return { down: n, error: `${n}'s permit site is down right now` }; }
    if (isFailedPage(text)) { if (await isDown(url, true)) { const n = downName(url); return { down: n, error: `${n}'s permit site is down right now` }; } return { failed: true, error: 'The city could not load that permit' }; }
    const all = db.sources(), src = cityFor(hostOf(url), b.city && str(b.city)), since = db.leads(new Date(Date.now() - 180 * DAY).toISOString().slice(0, 10));
    if (b.city && src) { const got = readList({ tables, text }, src).map(l => ({ ...l, approx: true, ...locate(l.address, src) })); 
      // One permit that names a person is the permit's own page, not a list, so it goes on to be read in full.
      const one = got.length === 1 && readPermit(text, tables).contacts.some(isPerson); if (got.length) { const list = keepLeads(src.id, got); if (!one) return { ...out, list, ...(!src.sheet && { fresh: got.filter(l => pageKey(l.link) || ownPage(l.link || '')).map(l => l.id) }) }; b = { ...b, leadId: got[0].id }; since.push(...[db.lead(got[0].id)].filter(Boolean)); } }
    // Searching a city by date also shows permits that are not in any report yet, so those are added on the way.
    const list0 = !b.city && all.find(s => s.id === b.src && s.kind === 'report' && hostOf(s.search) === hostOf(url));
    if (list0 && !pageKey(url) && !ownPage(url)) { const got = readList({ tables, text }, list0).map(l => ({ ...l, approx: true, ...locate(l.address, list0) })); if (got.length > 1) { const had = new Set(got.filter(l => db.lead(l.id)).map(l => l.id)); keepLeads(list0.id, got); out.fresh = got.filter(l => !had.has(l.id) && db.lead(l.id)).map(l => l.id); } }
    db.tx(() => { for (const [l, link] of linksOnPage(tables, since.filter(l => onSite(l, url, all)))) if (l.link !== link && !pageKey(l.link)) { const { firstSeen, moved, ...lead } = l; db.saveLead({ ...lead, link, detail: l.detail === 'done' ? 'done' : 'manual' }); out.linked++; } });
    // A list of permits, not one permit: several different permits of ours on one screen. A permit page may well have tables with links in it.
    const seen = new Set(tables.flatMap(t => (Array.isArray(t) ? t : []).flatMap(r => r && typeof r === 'object' ? Object.entries(r).filter(([k, v]) => /permit|record|case/i.test(k) && /\d/.test(v) && k !== 'link' && !/type|date|status/i.test(k)).map(x => x[1]) : [])));
    if (seen.size > 1 && !pageKey(url) && !ownPage(url)) return out;
    const at0 = src || all.find(s => s.search && hostOf(s.search) === hostOf(url)), near = b.leadId ? since : since.filter(l => onSite(l, url, all));
    let l = leadForPage(near, { url, text, hint: b.leadId }) || (b.leadId && leadForPage(since.filter(l => onSite(l, url, all)), { url, text }));
    // A permit you opened yourself that Sparrow did not have yet.
    if (!l && at0 && readPermit(text, tables).contacts.some(c => isPerson(c) || (ownPage(url) && c.company))) { const x = pageLead(text, at0); if (x && (x.issued || x.applied) < recent()) out.old = true; else if (x) { db.saveLead({ ...x, link: url, detail: 'manual', approx: true, ...locate(x.address, at0) }); l = db.lead(x.id); } }
    if (!l) return { ...out, own: ownPage(url), stranger: readPermit(text, tables).contacts.length > 0 };
    const d = readPermit(text, tables), people = d.contacts.filter(c => c.phone || c.email || c.name || c.company); if (!people.length || (!b.leadId && !pageKey(url) && !people.some(c => c.name))) return { ...out, match: true };
    const same = (a, c) => companyKey(a.company || a.name) === companyKey(c.company || c.name);
    for (const c of people) if (c.company && !c.phone) { const old = l.contacts.find(a => a.phone && same(a, c)); if (old) c.phone = old.phone; } // the page may leave out a number the report had
    // A page that names only a person still gives the number for the one company on that permit.
    const firms = [...new Set(l.contacts.map(c => c.company).filter(Boolean))], known = people.some(c => c.company);
    learn([{ contacts: known || firms.length !== 1 ? people : people.filter(c => c.role !== 'owner').map(c => ({ ...c, company: firms[0] })) }]);
    db.set('people', learnPeople(people, db.get('people', {}), firms.length === 1 ? firms[0] : null));
    const reach = people.some(c => c.phone || c.email), who = applicantOf({ detail: 'done', contacts: people }), found = reach || !!who, at = all.find(s => s.id === l.source), tally = { read: (at?.people?.read || 0) + 1, found: (at?.people?.found || 0) + found }; if (at) db.putSource({ ...at, people: tally });
    scanner.apply(l.id, { ...d, contacts: [...people, ...l.contacts.filter(c => !people.some(a => same(a, c)))].slice(0, 8) });
    return { ...out, match: true, saved: true, leadId: l.id, reach, who: !!who, ...(tally.read >= 6 && !tally.found && { quiet: at.city || at.name }) };
}
/** The browser helper, made for this exact address so there is nothing to set up. */
function helper(req) {
  const h = String(req.headers.host || ''); if (!/^[a-z0-9.-]+(:\d+)?$/i.test(h)) throw bad('Open Sparrow by its web address first');
  const site = `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${h}`, dir = join(ROOT, 'extension'), read = f => readFileSync(join(dir, f), 'utf8');
  const cities = [...new Set([...builtins().filter(s => s.kind === 'accela').map(s => new URL(s.base).host), ...db.sources().flatMap(s => s.hosts || [])])].map(c => `https://${c.split('.').length > 2 && !/\.gov$/.test(c) ? c : '*.' + c}/*`).concat('https://*.iworq.net/*', 'https://maps.canyoncounty.id.gov/*');
  const m = JSON.parse(read('manifest.json').replaceAll('SPARROW', site)), fill = a => a.flatMap(x => x === 'CITIES' ? cities : [x]);
  m.host_permissions = fill(m.host_permissions); for (const c of m.content_scripts) c.matches = fill(c.matches);
  return zip([['manifest.json', JSON.stringify(m, null, 2)], ['config.js', `const SPARROW = ${JSON.stringify(site)};\n`], ...['background.js', 'page.js', 'site.js'].map(f => [f, read(f)]), ['icon.png', readFileSync(join(PUB, 'icons/192.png'))]].map(([n, d]) => [`sparrow-sync/${n}`, d]));
}

const api = {
  'GET /api/state': (_, u, crm = db.crm(), s = settings(), sources = db.sources()) => ({
    settings: s, coverage: coverage(s.place, s.radius, sources), nextScan: (db.get('lastScan')?.at || Date.now()) + EVERY, leads: fillPeople(fillPhones(groupJobs(applyBook(db.leads(new Date(Date.now() - 180 * DAY).toISOString().slice(0, 10)), db.get('book', {})).filter(l => l.stage !== 'closed' || crm[l.id]), crm).slice(0, 8000), db.get('phones', {})), db.get('people', {})), crm, activities: db.activities(),
    sources, down: downNow(), scan: scanner.status, lastScan: db.get('lastScan'), seenAt: db.get('seenAt', 0), demo: process.env.SPARROW_DEMO === '1', locked: !!PASSWORD,
  }),
  'GET /api/status': () => ({ scan: scanner.status, lastScan: db.get('lastScan') }),
  'GET /api/places': (_, u) => u.searchParams.has('lat') ? [nearestPlace(+u.searchParams.get('lat'), +u.searchParams.get('lng'))].filter(Boolean) : searchPlaces(u.searchParams.get('q')),
  'PUT /api/settings': b => {
    const s = settings();
    if (b.place) { if (!(Math.abs(b.place.lat) <= 90 && Math.abs(b.place.lng) <= 180)) throw bad('Pick a place from the list'); s.place = { name: str(b.place.name), lat: +b.place.lat, lng: +b.place.lng }; }
    if (b.radius != null) { if (!RADII.includes(+b.radius)) throw bad('Pick 10, 40 or 100 miles'); s.radius = +b.radius; }
    if (b.service in SERVICES) s.service = b.service;
    for (const k of ['company', 'me', 'emailSubject']) if (b[k] != null) s[k] = str(b[k]);
    if (b.emailBody != null) s.emailBody = str(b.emailBody, 4000);
    if (Array.isArray(b.saved)) s.saved = b.saved.slice(0, 30).map(x => ({ name: str(x.name, 60), filters: x.filters && typeof x.filters === 'object' ? x.filters : {} }));
    db.set('settings', s); return s;
  },
  'POST /api/scan': () => { scanner.run(); if (process.env.SPARROW_DEMO !== '1' && process.env.SPARROW_ALLOW_LOCAL !== '1') readKnown(); return { scan: scanner.status }; },
  'POST /api/seen': () => { db.set('seenAt', Date.now()); return {}; },
  'POST /api/activity': b => {
    needLead(b.leadId);
    if (!(b.outcome in OUTCOMES)) throw bad('Pick what happened');
    const a = { leadId: b.leadId, ts: Date.now(), kind: ['call', 'email', 'note'].includes(b.kind) ? b.kind : 'note', outcome: b.outcome, note: str(b.note, 4000), who: str(b.who) };
    if ('followUp' in b) a.followUp = day(b.followUp);
    return db.tx(() => { const c = applyActivity(db.crmOne(b.leadId) || {}, a); db.putCrm(b.leadId, c); a.id = db.addActivity(a); return { crm: c, activity: a }; });
  },
  'PATCH /api/crm': b => {
    needLead(b.leadId);
    const c = { status: 'new', ...db.crmOne(b.leadId) };
    if (b.status in PIPELINE) c.status = b.status;
    if ('followUp' in b) c.followUp = day(b.followUp);
    for (const k of ['dnc', 'hidden', 'saved']) if (k in b) c[k] = !!b[k];
    if (b.contact) {
      const p = phone(b.contact.phone), e = email(b.contact.email);
      if (b.contact.phone && !p) throw bad('Enter a 10-digit phone number');
      if (b.contact.email && !e) throw bad('That email address is not complete');
      c.contact = { role: 'added', name: str(b.contact.name), company: str(b.contact.company), phone: p, email: e };
    }
    db.putCrm(b.leadId, c); return c;
  },
  'POST /api/enrich': async b => { needLead(b.leadId); return scanner.enrichLead(b.leadId); },
  'POST /api/parse': b => {
    needLead(b.leadId);
    const d = parseDetail(str(b.text, 150000), { toNumber, phone, email });
    if (!d.contacts.some(c => c.phone || c.email || c.name)) throw bad('No contact found in that text. Copy the whole permit page, or add the contact by hand.');
    return scanner.apply(b.leadId, d);
  },
  'POST /api/report-link': async b => {
    const { bytes } = await get(str(b.url, 600), { raw: true, max: 30e6 });
    return importReport(bytes, { name: b.url, city: b.city || cityFor(hostOf(b.url))?.city });
  },
  'POST /api/sources': async b => { let s; try { s = await sourceFromUrl(str(b.url, 600), settings().place); } catch (e) { if (!b.city || !/^https:/.test(str(b.url))) throw e; return learnSite(b); } if (b.name) s.name = str(b.name, 80); db.putSource(s); return s; },
  'PATCH /api/sources': b => { const s = db.sources().find(x => x.id === b.id); if (!s) throw bad('Not found', 404); s.off = !!b.off; db.putSource(s); return s; },
  'DELETE /api/sources': b => { const s = db.sources().find(x => x.id === b.id); if (!s?.custom) throw bad('Only portals you added can be removed. Switch this one off instead.'); db.delSource(b.id); return {}; },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const SEC = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const send = (req, res, code, body, headers = {}) => {
  let b = Buffer.isBuffer(body) ? body : Buffer.from(body);
  if (b.length > 1400 && /text|json|svg|manifest/.test(headers['content-type'] || '') && /gzip/.test(req.headers['accept-encoding'] || '')) { b = gzipSync(b); headers['content-encoding'] = 'gzip'; }
  res.writeHead(code, { ...SEC, ...headers, 'content-length': b.length }); res.end(req.method === 'HEAD' ? undefined : b);
};
const json = (req, res, code, o, h = {}) => send(req, res, code, JSON.stringify(o), { 'content-type': 'application/json', 'cache-control': 'no-store', ...h });

async function body(req, max = 2e5) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw bad('Expected JSON', 415);
  let s = ''; for await (const c of req) { s += c; if (s.length > max) throw bad('Too large', 413); }
  try { const o = JSON.parse(s || '{}'); if (!o || typeof o !== 'object') throw 0; return o; } catch { throw bad('Could not read that request'); }
}

export const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/healthz') return send(req, res, 200, 'ok', { 'content-type': 'text/plain' });
    if (u.pathname === '/api/login' && req.method === 'POST') {
      fails = fails.filter(t => t > Date.now() - 900000);
      if (fails.length >= 20) throw bad('Too many tries. Wait 15 minutes.', 429);
      if (!PASSWORD || !same((await body(req)).password, PASSWORD)) { fails.push(Date.now()); throw bad('That password is not right', 401); }
      const https = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return json(req, res, 200, {}, { 'set-cookie': `sparrow=${token()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=7776000${https}` });
    }
    if (u.pathname.startsWith('/api/')) {
      if (!authed(req)) throw bad('Sign in first', 401);
      if (u.pathname === '/api/report' && req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/pdf') throw bad('Choose a PDF file', 415);
        const parts = []; let n = 0;
        for await (const c of req) { n += c.length; if (n > 30e6) throw bad('That file is over 30 MB', 413); parts.push(c); }
        const r = await importReport(Buffer.concat(parts), { name: str(u.searchParams.get('name')), city: u.searchParams.get('city') || cityFor(str(u.searchParams.get('host')))?.city }); gotFile(str(u.searchParams.get('url'), 1000)); return json(req, res, 200, r);
      }
      if (u.pathname === '/api/sync.zip' && req.method === 'GET') return send(req, res, 200, helper(req), { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="sparrow-sync.zip"', 'cache-control': 'no-store' });
      const big = sync[`${req.method} ${u.pathname}`]; if (big) return json(req, res, 200, await big(await body(req, 3e6), u));
      const fn = api[`${req.method} ${u.pathname}`]; if (!fn) throw bad('Not found', 404);
      return json(req, res, 200, await fn(req.method === 'GET' ? null : await body(req), u));
    }
    if (!/^(GET|HEAD)$/.test(req.method)) throw bad('Not allowed', 405);
    let f = norm(join(PUB, decodeURIComponent(u.pathname)));
    if (f !== PUB && !f.startsWith(PUB.endsWith(sep) ? PUB : PUB + sep)) throw bad('Not found', 404);
    if (u.pathname === '/') f = join(PUB, 'index.html');
    let data; try { if (!statSync(f).isFile()) throw 0; data = readFileSync(f); } catch { throw bad('Not found', 404); }
    send(req, res, 200, data, { 'content-type': MIME[extname(f)] || 'application/octet-stream', 'cache-control': /vendor|icons/.test(f) ? 'public, max-age=604800' : 'no-cache' });
  } catch (e) {
    if (!e.code || typeof e.code !== 'number') { if (!/URI|URL/.test(e.message)) console.error(e.message); e = Object.assign(bad(e.message || 'Something went wrong', 400), { choose: e.choose }); }
    if (!res.headersSent) json(req, res, e.code, { error: e.message, choose: e.choose }); else res.end();
  }
});
server.listen(PORT, HOST, () => console.log(`Sparrow is running at http://localhost:${server.address().port}`));
if (process.env.SPARROW_DEMO !== '1') {
  setInterval(scanner.tick, 60000).unref();
  // Reports already known to be open for download. Their contractor phone numbers fill in leads in every city.
  setTimeout(readKnown, 3000).unref(); setInterval(readKnown, 6 * 3600e3).unref();
}
