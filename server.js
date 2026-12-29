import http from 'node:http';
import { randomBytes, createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize as norm, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAY, SERVICES, PIPELINE, OUTCOMES, applyActivity, groupJobs, fillPhones, bestContact, companyKey, titleOf } from './public/core.js';
import { openDb } from './lib/db.js';
import { makeScanner, EVERY } from './lib/scan.js';
import { searchPlaces, nearestPlace, coverage, locate } from './lib/places.js';
import { sourceFromUrl, builtins } from './lib/sources.js';
import { phone, email, toNumber } from './lib/normalize.js';
import { parseDetail } from './lib/accela.js';
import { readReport } from './lib/reports.js';
import { get } from './lib/net.js';
import { applyBook, leadForPage, lookup, numbersOn, reachable, readList, readPermit, stepFor } from './lib/sync.js';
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
for (const b of builtins()) if (b.kind === 'report') db.putSource({ ...db.sources().find(s => s.id === b.id), ...b }); // keeps what was learned, refreshes the rest
let secret = db.get('secret'); if (!secret) db.set('secret', secret = randomBytes(32).toString('hex'));
const token = () => createHmac('sha256', secret).update(createHash('sha256').update(PASSWORD).digest()).digest('hex');
const same = (a, b) => { const h = x => createHash('sha256').update(String(x)).digest(); return timingSafeEqual(h(a), h(b)); };
const authed = req => !PASSWORD || same((req.headers.cookie || '').match(/(?:^|; )sparrow=([a-f0-9]+)/)?.[1] || '', token());
let fails = [];

const bad = (m, c = 400) => Object.assign(new Error(m), { code: c });
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const day = v => { if (v == null || v === '') return null; if (!/^\d{4}-\d\d-\d\d$/.test(v) || !Number.isFinite(Date.parse(v))) throw bad('That date is not valid'); return v; };
const needLead = id => db.lead(id) || (() => { throw bad('That permit is no longer here', 404); })();

function keepLeads(id, leads) {
  let added = 0; const days = leads.map(l => l.issued || l.applied).sort(), src = db.sources().find(s => s.id === id);
  db.tx(() => { for (const l of leads) if (db.saveLead(l) === 'new') added++; });
  db.putSource({ ...src, newest: [src.newest, days.at(-1)].filter(Boolean).sort().at(-1), lastAt: Date.now() });
  return { city: src.city, count: leads.length, added, from: days[0], to: days.at(-1) };
}
async function importReport(bytes, hint) { const r = await readReport(bytes, db.sources(), hint); return keepLeads(r.src.id, r.leads); }

// ---------- syncing contacts from pages the person opens ----------
const allLeads = () => fillPhones(applyBook(db.leads(new Date(Date.now() - 180 * DAY).toISOString().slice(0, 10)), db.get('book', {})));
const cityFor = (host, name) => { const all = db.sources().filter(s => s.kind === 'report'); return all.find(s => s.city === name) || all.find(s => s.hosts?.some(h => host === h || host.endsWith('.' + h))); };
const hostOf = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };
const brief = l => { const b = bestContact(l); return { id: l.id, no: l.no, title: titleOf(l), who: b?.company || b?.name || null, address: l.address, city: l.city }; };
/** The next lead in the queue that still has no phone or email. Leads the last sync filled in drop out by themselves. */
function nextUp(gone = []) {
  const byId = new Map(allLeads().map(l => [l.id, l])), crm = db.crm();
  const ids = db.get('queue', []).filter(id => { const l = byId.get(id); return l && !gone.includes(id) && !reachable(l, crm[id]) && !crm[id]?.dnc && !crm[id]?.hidden; });
  db.set('queue', ids);
  return { next: ids.length ? stepFor(byId.get(ids[0])).url : null, left: ids.length };
}
const sync = {
  'POST /api/sync/start': b => {
    if (!Array.isArray(b.ids) || !b.ids.length) throw bad('Nothing to sync');
    db.set('queue', [...new Set(b.ids.slice(0, 5000).map(x => str(x, 200)))]); const n = nextUp();
    if (!n.next) throw bad('Every one of these already has a contact'); return n;
  },
  'POST /api/sync/page': b => {
    const url = str(b.url, 2000), l = leadForPage(allLeads(), { url, text: '' }) || (b.leadId && db.lead(str(b.leadId))) || null, src = cityFor(hostOf(url));
    if (!l || (src && hostOf(url) !== hostOf(l.link))) return { mode: src ? 'city' : null };
    return { mode: hostOf(url) === hostOf(l.link) ? 'permit' : 'lookup', lead: brief(l), lookup: lookup(l).url };
  },
  'POST /api/sync/read': b => {
    const url = str(b.url, 2000), text = String(b.text || '').slice(0, 400000), leads = allLeads();
    if (b.numbers) return { numbers: numbersOn(text) };
    const l = leadForPage(leads, { url, text, hint: b.leadId }); if (!l) return { match: false };
    const d = readPermit(text), people = d.contacts.filter(c => c.phone || c.email || c.name || c.company);
    if (!people.length) return { match: true, saved: false, lead: brief(l), numbers: numbersOn(text) };
    const now = scanner.apply(l.id, { ...d, contacts: people }), reach = people.some(c => c.phone || c.email);
    const names = new Set(people.filter(c => c.phone).map(c => companyKey(c.company)).filter(k => k.length > 5));
    const also = leads.filter(x => x.id !== l.id && !reachable(x) && x.contacts.some(c => names.has(companyKey(c.company)))).length;
    return { match: true, saved: true, reach, also, lead: brief(now), contacts: people, numbers: reach ? [] : numbersOn(text), ...(reach ? nextUp([l.id]) : {}) };
  },
  'POST /api/sync/pick': b => {
    const l = needLead(b.leadId), p = phone(b.phone), e = email(b.email), who = bestContact(l); if (!p && !e) throw bad('That number is not complete');
    if (companyKey(who?.company).length > 5) { const book = db.get('book', {}), k = companyKey(who.company); book[k] = { phone: p || book[k]?.phone || null, email: e || book[k]?.email || null }; db.set('book', book); }
    else { const c = { status: 'new', ...db.crmOne(l.id) }; c.contact = { role: 'added', name: who?.name || null, company: who?.company || null, phone: p, email: e }; db.putCrm(l.id, c); }
    return nextUp([l.id]);
  },
  'POST /api/sync/next': b => {
    const l = b.skip && db.lead(str(b.skip)), k = l && companyKey(bestContact(l)?.company); // skipping a company skips all its jobs
    return nextUp(!l ? [] : [l.id, ...(k?.length > 5 ? allLeads().filter(x => x.contacts.some(c => companyKey(c.company) === k)).map(x => x.id) : [])]);
  },
  'POST /api/sync/list': b => {
    let src = cityFor(hostOf(b.url), b.city); if (src && !b.city && !String(b.text).toLowerCase().includes(src.city.toLowerCase())) src = null; // some permit sites serve many cities
    if (!src) throw Object.assign(bad('Which city is this?'), { choose: db.sources().filter(s => s.kind === 'report').map(s => s.city) });
    const leads = readList(b, src).map(l => ({ ...l, approx: true, ...locate(l.address, src) })); if (!leads.length) throw bad('No permit list was found on this page. Run a search first, then try again.');
    return keepLeads(src.id, leads);
  },
};
/** The browser helper, made for this exact address so there is nothing to set up. */
function helper(req) {
  const h = String(req.headers.host || ''); if (!/^[a-z0-9.-]+(:\d+)?$/i.test(h)) throw bad('Open Sparrow by its web address first');
  const site = `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${h}`, dir = join(ROOT, 'extension'), read = f => readFileSync(join(dir, f), 'utf8');
  const cities = [...new Set([...builtins().filter(s => s.kind === 'accela').map(s => new URL(s.base).host), ...builtins().flatMap(s => s.hosts || [])])].map(c => `https://${c.split('.').length > 2 && !/\.gov$/.test(c) ? c : '*.' + c}/*`).concat('https://www.google.com/search*');
  const m = JSON.parse(read('manifest.json').replaceAll('SPARROW', site)), fill = a => a.flatMap(x => x === 'CITIES' ? cities : [x]);
  m.host_permissions = fill(m.host_permissions); for (const c of m.content_scripts) c.matches = fill(c.matches);
  return zip([['manifest.json', JSON.stringify(m, null, 2)], ['config.js', `const SPARROW = ${JSON.stringify(site)};\n`], ...['background.js', 'page.js', 'site.js'].map(f => [f, read(f)]), ['icon.png', readFileSync(join(PUB, 'icons/192.png'))]].map(([n, d]) => [`sparrow-sync/${n}`, d]));
}

const api = {
  'GET /api/state': (_, u, crm = db.crm(), s = settings(), sources = db.sources()) => ({
    settings: s, coverage: coverage(s.place, s.radius, sources), nextScan: (db.get('lastScan')?.at || Date.now()) + EVERY, leads: fillPhones(groupJobs(applyBook(db.leads(new Date(Date.now() - 180 * DAY).toISOString().slice(0, 10)), db.get('book', {})).filter(l => l.stage !== 'closed' || crm[l.id]), crm).slice(0, 8000)), crm, activities: db.activities(),
    sources, scan: scanner.status, lastScan: db.get('lastScan'), seenAt: db.get('seenAt', 0), demo: process.env.SPARROW_DEMO === '1', locked: !!PASSWORD,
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
  'POST /api/scan': () => { scanner.run(); return { scan: scanner.status }; },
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
    const { bytes } = await get(str(b.url, 600), { raw: true, max: 15e6 });
    return importReport(bytes, { name: b.url, city: b.city || cityFor(hostOf(b.url))?.city });
  },
  'POST /api/sources': async b => { const s = await sourceFromUrl(str(b.url, 600), settings().place); if (b.name) s.name = str(b.name, 80); db.putSource(s); return s; },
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
        for await (const c of req) { n += c.length; if (n > 15e6) throw bad('That file is over 15 MB', 413); parts.push(c); }
        return json(req, res, 200, await importReport(Buffer.concat(parts), { name: str(u.searchParams.get('name')), city: u.searchParams.get('city') || cityFor(str(u.searchParams.get('host')))?.city }));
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
if (process.env.SPARROW_DEMO !== '1') setInterval(scanner.tick, 60000).unref();
