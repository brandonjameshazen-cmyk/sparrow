import { WORK, SERVICES, OUTCOMES, PIPELINE, scoreLead, contactsOf, bestContact, applicantOf, approvedOn, approvalGap, byApproval, titleOf, money, ago, miles, daysSince, DAY } from './core.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const L = window.L, main = $('#main'), drawer = $('#drawer'), modal = $('#modal');
const preview = window.SPARROW_PREVIEW;

async function api(method, path, body) {
  if (preview) return preview.api(method, path, body);
  let r; try { r = await fetch('/api/' + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) }); }
  catch { throw new Error('No connection. Check your internet and try again.'); }
  const j = await r.json().catch(() => ({ error: 'Something went wrong. Try again.' }));
  if (r.status === 401 && path !== 'login') { login(); throw new Error('Sign in first'); }
  if (!r.ok) throw new Error(j.error); return j;
}
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('sparrow.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('sparrow.' + k, JSON.stringify(v)); } catch { /* private window */ } } };

const F0 = { q: '', stage: 'all', work: [], prop: '', min: 0, days: 0, has: '', city: '', done: 'new', fresh: false, sort: 'approved' };
let S, filters = { ...F0, ...store.get('filters', {}) }, layout = 'list', shown = 12, shownWait = 12, shownBare = 12, outTab = 'all', outView = 'table', openId = null, poll;
if (!store.get('approvedFirst', false)) { filters.sort = 'approved'; store.set('approvedFirst', true); } // approved jobs lead the list; any other order can still be picked

const icon = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const I = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  leads: icon('<path d="M4 21V8l8-5 8 5v13M4 21h16M10 21v-6h4v6"/>'), out: icon('<path d="M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z"/>'), fu: icon('<path d="M4 6h16v15H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4"/>'),
  set: icon('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'), call: icon('<path d="M5 4h4l2 5-3 2a12 12 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/>'),
  mail: icon('<path d="M3 6h18v13H3zM3 7l9 7 9-7"/>'), scan: icon('<path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5"/>'), pin: icon('<path d="M12 21s7-6 7-11a7 7 0 1 0-14 0c0 5 7 11 7 11Z"/><circle cx="12" cy="10" r="2.4"/>'),
  sync: icon('<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7L12 17"/>'), find: icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>'), x: icon('<path d="M6 6l12 12M18 6 6 18"/>'), filt: icon('<path d="M4 6h16M7 12h10M10 18h4"/>'),
};

// ---------- data ----------
function hydrate(st) {
  S = st; const { place, radius, service } = S.settings;
  S.all = S.leads.map(prep).filter(l => !place || l.dist <= radius || S.crm[l.id]);
  function prep(l) {
    l.dist = place ? miles(place.lat, place.lng, l.lat, l.lng) : 0;
    const c = S.crm[l.id]; if (c?.contact) l = { ...l, contacts: [c.contact, ...l.contacts.filter(x => x.role !== 'added')] };
    return Object.assign(l, scoreLead(l, service), { fresh: Math.max(l.firstSeen || 0, l.moved || 0) > S.seenAt });
  }
}
const lead = id => S.all.find(l => l.id === id), crm = id => S.crm[id] || { status: 'new' };
const today = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const niceDay = s => { const [y, m, d] = s.split('-'), t = new Date(y, m - 1, d); return s === today() ? 'Today' : s === today(1) ? 'Tomorrow' : t.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); };
const touched = c => c.status !== 'new' || c.lastContact, justOk = l => { const c = crm(l.id); return touched(c) && !c.dnc && !['won', 'lost'].includes(c.status) && l.stage === 'awarded' && (l.moved || 0) > (c.lastContact || 0); }, dueCount = () => S.all.filter(l => { const c = crm(l.id); return justOk(l) || c.followUp && c.followUp <= today() && !c.dnc; }).length;
async function reload() { hydrate(await api('GET', 'state')); nav(); }

function match(l, f, skipStage) {
  const c = crm(l.id);
  if (l.stage === 'closed' || c.hidden) return false;
  if (S.settings.place && l.dist > S.settings.radius) return false;
  if (!skipStage && f.stage !== 'all' && l.stage !== f.stage) return false;
  if (f.done === 'new' && (touched(c) || c.dnc)) return false;
  if (f.done === 'old' && !touched(c)) return false;
  if (f.fresh && !l.fresh) return false;
  if (f.work.length && !f.work.some(w => l.tags.includes(w))) return false;
  if (f.prop && l.property !== f.prop) return false;
  if (f.min && !(l.value >= f.min)) return false;
  if (f.city && l.city !== f.city) return false;
  if (f.days && Date.now() - Date.parse(l.stage === 'awarded' ? seenDay(l) : l.applied || l.issued) > f.days * DAY) return false;
  if (f.has && !contactsOf(l).some(x => f.has === 'any' ? x.phone || x.email : x[f.has])) return false;
  if (f.q) {
    const t = [l.desc, l.type, l.address, l.city, l.zip, l.no, l.use, ...l.tags.map(k => WORK[k][0]), ...l.contacts.flatMap(x => [x.name, x.company])].join(' ').toLowerCase();
    // Commas mean "any of these"; words within a term must all appear.
    if (!f.q.toLowerCase().split(',').map(x => x.trim()).filter(Boolean).some(term => term.split(/\s+/).every(w => t.includes(w)))) return false;
  }
  return true;
}
const seenDay = l => approvedOn(l) || l.issued || l.applied || '';
const SORT = { approved: byApproval, score: (a, b) => b.score - a.score, new: (a, b) => seenDay(b).localeCompare(seenDay(a)), value: (a, b) => (b.value || 0) - (a.value || 0), near: (a, b) => a.dist - b.dist };

// ---------- words to say ----------
function fill(t, l, c) {
  const s = S.settings, svc = s.service === 'other' ? 'our service' : SERVICES[s.service][0].toLowerCase();
  const v = { first: c?.name?.split(/[\s,]+/)[0] || 'there', work: titleOf(l).replace(/[.…]$/, ''), address: l.address || l.city || 'your job site', service: svc, me: s.me || '[your name]', company: s.company || '[your company]' };
  return t.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m);
}
const SUBJECT = '{service} for {address}';
const BODY = 'Hi {first},\n\nI saw the permit for {address} ({work}). We provide {service} in the area and can work around your schedule.\n\nDo you have that lined up for this job yet? Happy to send a quick price.\n\n{me}\n{company}';
const cap = s => s[0].toUpperCase() + s.slice(1);
const mailto = (l, c) => `mailto:${encodeURIComponent(c.email).replace('%40', '@')}?subject=${encodeURIComponent(cap(fill(S.settings.emailSubject || SUBJECT, l, c)))}&body=${encodeURIComponent(fill(S.settings.emailBody || BODY, l, c).replace(/\n/g, '\r\n'))}`;
const tel = c => `tel:+1${c.phone.replace(/\D/g, '')}`;

// ---------- shell ----------
const VIEWS = { leads: ['Leads', I.leads, leadsView], outreach: ['Outreach', I.out, outreachView], followups: ['Follow-ups', I.fu, followView], setup: ['Settings', I.set, setupView] };
const view = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'leads';
function nav() {
  const n = { leads: S.all.filter(l => l.fresh && match(l, F0, true)).length, followups: dueCount() };
  $('#nav').innerHTML = `<div class="brand"><img src="${preview?.logo || 'logo.svg'}" alt="">Sparrow</div>` + Object.entries(VIEWS).map(([k, [t, i]]) => `<a href="#${k}" ${view() === k ? 'aria-current="page"' : ''}>${i}<span>${t}</span>${n[k] ? `<b aria-label="${n[k]} ${k === 'leads' ? 'new' : 'due'}">${n[k] > 99 ? '99+' : n[k]}</b>` : ''}</a>`).join('');
  document.title = n.leads ? `(${n.leads}) Sparrow` : 'Sparrow';
}
function render() { nav(); if (map) { map.remove(); map = null; } VIEWS[view()][2](); }
let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3400); }
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

// ---------- leads ----------
// When the city does not print the approval date, it is the day Sparrow saw the change, or a range when some days passed between looks.
const approvedText = l => {
  const d = approvedOn(l), gap = approvalGap(l) > 2, n = d && !gap ? null : daysSince(gap ? l.approvedAfter : l.applied);
  return n == null ? `Approved${d ? ` ${ago(d)}` : ''}` : n > 60 ? 'Approved' : n < 1 ? 'Approved today' : `Approved in the last ${n === 1 ? 'day' : `${n} days`}`;
};
const timeChip = l => l.stage === 'awarded' ? `<span class="chip ok">${I.check}${approvedText(l)}</span>` : `<span class="chip ${l.timing.key}">${l.timing.label}</span>`;
const dateLine = l => l.applied ? `Filed ${ago(l.applied)}` : '';
const where = l => [l.address, l.city].filter(Boolean).join(', ') || 'Address not listed';
// One lead is one row. The row answers what, where, how much and who; everything else is a click away.
function card(l) {
  const c = bestContact(l), x = crm(l.id), man = applicantOf(l), all = contactsOf(l), p = man?.phone ? man : c?.phone ? c : all.find(k => k.phone), e = man?.email ? man : c?.email ? c : all.find(k => k.email), k = man || p || e || c, id = esc(l.id), quiet = noPhones(l), read = l.detail === 'done';
  const find = !man && !read && !quiet, open = `<button class="btn${find ? ' main' : ''}" data-sync="${id}">${I.sync}${find ? 'Sync' : 'Open'}</button>`, big = find ? '' : ' main';
  const act = x.dnc ? '<span class="chip due">Do not contact</span>' : (find || (!p && !e) ? open : '') + (p ? `<a class="btn${big}" href="${tel(p)}" data-reach="call" data-id="${id}">${I.call}Call</a>` : '') + (e && !(find && p) ? `<a class="btn${p ? '' : big}" href="${esc(mailto(l, e))}" data-reach="email" data-id="${id}">${I.mail}Email</a>` : '');
  const who = k && (k.name || k.company), firm = k?.company || all.find(a => a.role === 'contractor' && a.company)?.company, office = p && p !== man && (man || p.company) ? 'Company number' : '';
  const note = man?.borrowed ? ['Applied for their other permits', office].filter(Boolean).join('. ') : man ? office || (p || e ? '' : 'No phone or email listed') : [office, isDown(l) ? 'City site is down right now' : openedId === l.id && !read ? 'Waiting for the permit page' : quiet ? 'This office does not name the applicant' : sheet(l) ? 'The city report names no applicant' : read ? 'No applicant on the permit' : 'Applicant not found yet'].filter(Boolean).join('. ');
  return `<article class="card lead${just === l.id ? ' synced' : openedId === l.id ? ' now' : ''}"><div class="l-job"><button class="open" data-open="${id}">${esc(titleOf(l))}</button><div class="row">${just === l.id ? '<span class="chip ok">Just synced</span>' : openedId === l.id ? '<span class="chip hot">Syncing now</span>' : ''}${l.fresh ? '<span class="chip new">New</span>' : ''}${timeChip(l)}<span class="sm mid">${esc(l.tags.slice(0, 2).map(t => WORK[t][0]).join(', '))}</span></div></div>
  <div class="l-where"><span>${esc(l.address || 'Address not listed')}</span><span class="sm mid">${esc(l.city || '')}${l.city ? ', ' : ''}${l.approx ? 'about ' : ''}${Math.max(1, Math.round(l.dist))} mi</span></div>
  <div class="l-val"><b>${l.value ? money(l.value) : '<span class="mid none">Not listed</span>'}</b><span class="sm mid">${dateLine(l)}</span></div>
  <div class="l-who">${who ? `<b>${esc(who)}</b>` : `<span class="mid">${p || e ? 'Name not listed' : 'No contact yet'}</span>`}${k?.name && firm ? `<span class="sm mid">${esc(firm)}</span>` : ''}${p || e ? `<span class="ph">${esc(p?.phone || e.email)}</span>${p && e ? `<span class="sm mid">${esc(e.email)}</span>` : ''}` : ''}${note ? `<span class="sm mid">${esc(note)}</span>` : ''}</div>
  <div class="l-act">${act}</div></article>`;
}
const leadRows = r => `<div class="leads"><div class="lhead" aria-hidden="true"><span>Job</span><span>Location</span><span>Value</span><span>Contact</span><span></span></div>${r.map(card).join('')}</div>`;
const seg = (name, val, o) => `<div class="seg" role="group">${o.map(([k, t, n]) => `<button data-seg="${name}" data-v="${k}" aria-pressed="${k === val}">${t}${n == null ? '' : ` <i>${n}</i>`}</button>`).join('')}</div>`;
const sel = (id, label, val, o) => `<label class="f">${label}<select data-f="${id}">${o.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(val) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
function filterPanel() {
  const f = filters, cities = [...new Set(S.all.map(l => l.city).filter(Boolean))].sort();
  return `${S.settings.saved.length ? `<div><h3>Saved searches</h3>${S.settings.saved.map((s, i) => `<div class="row"><button class="link grow" data-saved="${i}">${esc(s.name)}</button><button class="link mid" data-unsave="${i}" aria-label="Delete ${esc(s.name)}">Remove</button></div>`).join('')}</div>` : ''}
  <div><h3>Type of work</h3><div class="wrap">${Object.entries(WORK).map(([k, [t]]) => `<button class="pick" data-work="${k}" aria-pressed="${f.work.includes(k)}">${t}</button>`).join('')}</div></div>
  ${sel('min', 'Job value', f.min, [[0, 'Any value'], [10000, '$10K and up'], [50000, '$50K and up'], [250000, '$250K and up'], [1000000, '$1M and up'], [10000000, '$10M and up']])}
  ${sel('prop', 'Property', f.prop, [['', 'Any property'], ['residential', 'House'], ['multifamily', 'Apartments and condos'], ['commercial', 'Commercial']])}
  ${sel('has', 'Contact info', f.has, [['', 'Any'], ['any', 'Has phone or email'], ['phone', 'Has phone'], ['email', 'Has email']])}
  ${sel('days', 'Filed or issued', f.days, [[0, 'Any time'], [3, 'Last 3 days'], [10, 'Last 10 days'], [30, 'Last 30 days'], [90, 'Last 90 days']])}
  ${sel('city', 'City', f.city, [['', 'All cities'], ...cities.map(c => [c, c])])}
  ${sel('done', 'Outreach', f.done, [['new', 'Not contacted yet'], ['old', 'Already contacted'], ['all', 'Everyone']])}
  <div class="row"><button class="btn" data-do="save">Save search</button><button class="link" data-do="clear">Clear all</button></div>`;
}
function banner() {
  const s = S.scan, l = S.lastScan;
  if (s.running) return `<div class="note" role="status"><b>Scanning</b><span class="sm">${esc(s.step)}</span><span class="prog"><i style="width:${s.total ? Math.round(s.done / s.total * 100) : 6}%"></i></span><span class="sm">${s.found} new</span></div>`;
  const n = S.all.filter(x => x.fresh && match(x, F0, true)), aw = n.filter(x => x.moved > S.seenAt).length;
  if (n.length) return `<div class="note"><span><b>${n.length} new ${n.length === 1 ? 'lead' : 'leads'}</b>${aw ? `, ${aw} just approved` : ''}</span><span class="grow"></span><button class="link" data-do="fresh">${filters.fresh ? 'Show all leads' : 'Show only new'}</button><button class="link" data-do="seen">Mark as seen</button></div>`;
  const due = S.coverage.filter(c => c.how === 'report' && stale(c));
  if (due.length && view() === 'leads' && !mainCities().length) return `<div class="note"><span><b>Get ${due.map(c => esc(c.city)).join(' and ')} permits too.</b> ${due.length > 1 ? 'Add their newest reports.' : 'Add its newest report.'}</span><span class="grow"></span>${due.map(c => `<button class="link" data-report="${esc(c.report)}">Add ${esc(c.city)}</button>`).join('')}</div>`;
  if (l && l.tried && !l.ok) return '<div class="note bad"><b>The last scan could not read any permit sites.</b><a href="#setup">See why</a></div>';
  return '';
}
// One look answers "did every city work?"
const MAIN = ['Boise', 'Meridian', 'Nampa', 'Caldwell', 'Eagle', 'Kuna', 'Star', 'Middleton', 'Garden City'];
const mainCities = () => MAIN.map(m => S.coverage.find(c => c.city === m)).filter(c => c && c.name.endsWith(', ID'));
const cityLeads = c => S.all.filter(l => l.city?.toLowerCase() === c.city.toLowerCase()).length;
const cityState = c => c.how === 'auto' ? (c.count == null ? ['wait', 'Waiting for its first scan'] : ['ok', 'Working']) : c.how === 'error' ? ['bad', 'Last scan failed'] : c.how === 'report' ? (!c.newest ? ['add', 'Add its permits'] : stale(c) ? ['add', 'Add newer permits'] : ['ok', 'Up to date']) : c.how === 'part' ? ['part', 'Partly covered'] : ['off', 'Not covered'];
function cityStrip() {
  const all = mainCities(); if (!all.length) return '';
  const l = S.lastScan;
  return `<section class="cities" aria-label="City check"><div class="sm"><b>City check</b> <span class="mid">${S.scan.running ? 'Scanning now' : l ? `Last scan ${clock(l.at)}` : 'Not scanned yet'}</span> <a href="#setup">Details</a></div><ul>${all.map(c => { const [k, t] = cityState(c); const body = `<b>${esc(c.city)}</b> ${cityLeads(c)}<span>${t}</span>`; return `<li class="${k}">${k === 'add' ? `<button data-report="${esc(c.report)}">${body}</button>` : body}</li>`; }).join('')}</ul></section>`;
}
function leadsView() {
  const s = S.settings;
  if (!s.place) { main.innerHTML = `<div class="empty" style="margin-top:8vh"><img src="${preview?.logo || 'logo.svg'}" alt=""><h1>Where do you work?</h1><p class="mid">Set your location and how far you'll drive. Sparrow finds the permit offices in that circle and pulls in the jobs.</p><button class="btn main" data-do="area">${I.pin}Set my area</button></div>`; return; }
  main.innerHTML = `<div class="top"><div class="bar"><h1 class="grow">Leads</h1><button class="btn areabtn" data-do="area">${I.pin}${esc(s.place.name)}, ${s.radius} mi</button><button class="btn" data-do="scan" id="scanbtn">${I.scan}<span></span></button><button class="btn main" data-do="syncall">${I.sync}Sync all permits</button></div>
  <div id="banner"></div><div id="cities"></div>
  <div class="bar"><label class="search">${I.find}<input id="q" type="search" aria-label="Search permits" placeholder="Search: concrete, demolition, a street, a builder" value="${esc(filters.q)}"></label><button class="btn only-m" data-do="filters">${I.filt}Filters<span id="fcount"></span></button></div>
  <div class="bar"><span id="stages"></span><span class="grow"></span><select id="sort" aria-label="Sort by" style="width:auto">${[['approved', 'Approved first'], ['score', 'Best first'], ['new', 'Newest'], ['value', 'Highest value'], ['near', 'Closest']].map(([k, t]) => `<option value="${k}" ${k === filters.sort ? 'selected' : ''}>${t}</option>`).join('')}</select>${seg('layout', layout, [['list', 'List'], ['map', 'Map']])}</div></div>
  <div class="cols"><aside class="filters side" aria-label="Filters">${filterPanel()}</aside><div id="list"></div></div>`;
  list();
}
// ---------- syncing contacts ----------
// Sync opens the government's page for a permit. A small browser helper reads it there, and the row here fills in by itself.
const reach = l => contactsOf(l).some(c => c.phone || c.email), phoneSized = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent), noPhones = l => { const s = S.sources.find(x => x.id === l.source); return !!s && (s.noPhones || (s.people?.read >= 6 && !s.people.found)); };
// A lead is ready when there is a number and the person who applied. A company number alone is not enough.
const ready1 = l => reach(l) && (!!applicantOf(l) || l.detail === 'done');
const srcOf = l => S.sources.find(x => x.id === l.source), sheet = l => !!srcOf(l)?.sheet; // its city lists permits in reports, so there is no page per permit to open
const pageOf = l => { const s = srcOf(l); return s?.sheet ? s.site : s?.search && l.link === s.home && !s.search.includes('{no}') ? s.search : l.link; };
let needIds = [], bareIds = [], wantSync = null, openedId = null; const kept = new Set(); // synced rows stay where they were, so the next one is right below
const CITY_ORDER = ['Meridian', 'Eagle', 'Nampa', 'Caldwell', 'Kuna', 'Star', 'Middleton', 'Boise'];
// The one synced last stands out in green for a minute, or until the next one is synced.
let just = null, justT = 0;
function justSynced(id) { just = id; clearTimeout(justT); justT = setTimeout(() => { just = null; if (view() === 'leads') list(); }, 60000); }
const helperOn = () => parseInt(document.documentElement.dataset.helper) >= 8;
async function startSync(want) {
  if (preview) return toast('This preview is a snapshot. Sync works on your live site.');
  if (!helperOn()) { wantSync = want; return helperModal(); }
  if (want.all) { // every city in turn: its new permits first, then the people who applied
    const near = S.sources.filter(s => !s.off && s.state === 'ID'), rank = s => { const i = CITY_ORDER.indexOf(s.city); return i < 0 ? 99 : i; }, stops = [];
    for (const s of near.sort((a, b) => rank(a) - rank(b))) {
      const name = s.city || s.name.replace(/, ID$/, ''); if (s.kind === 'report' && (s.pdf || !s.sheet) && (s.behind || S.coverage.some(c => c.report === s.report))) stops.push({ name, city: s.city });
      const ids = needIds.filter(id => lead(id)?.source === s.id); if (ids.length && s.search && !isDown({ source: s.id })) stops.push({ name, ids });
    }
    if (!stops.length) return toast('Everything is synced');
    return document.dispatchEvent(new CustomEvent('sparrow-open', { detail: JSON.stringify({ stops }) }));
  }
  // Everything else waiting in the same city comes along, so the helper can offer the next one.
  const src = want.src || lead(want.leadId)?.source, ids = want.city ? [] : [...(want.leadId ? [want.leadId] : []), ...needIds.filter(id => id !== want.leadId && lead(id)?.source === src)];
  const to = want.src ? await api('POST', 'sync/next', { ids, start: true }) : await api('POST', 'sync/open', want);
  if (to.end) return toast('Every lead in that city has been synced');
  if (to.down) { await reload(); if (view() === 'leads') list(); return toast(`${to.down}'s permit site is down right now. Sparrow will say when it is back.`); }
  S.down = (S.down || []).filter(d => d.host !== new URL(to.url).host);
  if (to.leadId) { openedId = to.leadId; kept.add(to.leadId); if (view() === 'leads') list(); }
  if (to.doneId) { kept.add(to.doneId); await reload(); justSynced(to.doneId); if (view() === 'leads') list(); }
  if (to.sheet) toast(`Opening ${to.sheet}'s reports`);
  document.dispatchEvent(new CustomEvent('sparrow-open', { detail: JSON.stringify({ ...to, ids: to.sheet ? [] : ids }) }));
}
/** One button per city that still has leads without a contact. */
function cityButtons() {
  const n = new Map(); for (const id of bareIds) { const s = lead(id)?.source; n.set(s, (n.get(s) || 0) + 1); }
  const b = [...n].map(([id, c]) => [S.sources.find(s => s.id === id), c]).filter(([s]) => s?.search).sort((a, z) => z[1] - a[1]).map(([s, c]) => `<button class="btn" data-syncsrc="${esc(s.id)}">${I.sync}${esc(s.city || s.name.replace(/, ID$/, ''))} <span class="mid">${c.toLocaleString('en-US')}</span></button>`);
  const d = (S.down || []).filter(d => S.all.some(l => d.ids.includes(l.source))).map(d => `<span class="sm mid">${esc(d.name)}'s site is down right now</span>`);
  const r = S.sources.filter(s => s.kind === 'report' && (s.pdf || !s.sheet) && (s.behind || S.coverage.some(c => c.report === s.report))).map(s => `<button class="btn" data-city="${esc(s.city)}">${I.sync}${esc(s.city)} ${s.pdf ? 'reports' : 'permits'}</button>`);
  const reports = r.length ? `<div class="row citysync"><b>Get new permits</b>${r.join('')}</div>` : '';
  return reports + (b.length + d.length ? `<div class="row citysync"><b>Find applicants</b>${b.join('')}${d.join('')}</div>` : '');
}
const isDown = l => (S.down || []).some(d => d.ids.includes(l.source));
// While a city is down, keep checking, and say when it is back.
setInterval(async () => {
  if (!S?.down?.length || document.hidden || preview) return; const was = S.down;
  try { const now = (await api('POST', 'sync/recheck', {})).down, back = was.filter(d => !now.some(x => x.host === d.host)); S.down = now; if (back.length) { if (view() === 'leads') list(); toast(`${back.map(d => d.name).join(' and ')}'s permit site is back`); } } catch { /* next time */ }
}, 120000);
function helperModal() {
  if (phoneSized()) { modal.innerHTML = '<div class="mb"><h2>Sync from a computer</h2><p>Sync needs a small helper that only works in Chrome or Edge on a computer. What you sync there shows up here on your phone too.</p><button class="btn main" data-do="cancel">OK</button></div>'; return modal.showModal(); }
  const old = !!(document.documentElement.dataset.sync || document.documentElement.dataset.helper);
  modal.innerHTML = `<div class="mb"><h2>${old ? 'Update the Sync helper' : 'Set up Sync, one time'}</h2><p>${old ? 'The new one shows you each step on the city page and rings what to click.' : 'City sites only open for people, so you open each permit and this small helper reads it for you. It works in Chrome and Edge on a computer.'}</p>
  <ol class="steps"><li><a class="btn main" href="/api/sync.zip" download="sparrow-sync.zip">Download the helper</a><p>Unzip it. Keep the folder somewhere it can stay.</p></li>
  <li><p>Open a new tab and go to this address:</p><div class="row"><code>chrome://extensions</code><button class="btn" data-do="copyext">Copy</button></div><p>${old ? 'Press <b>Remove</b> on the old Sparrow Sync.' : 'Turn on <b>Developer mode</b> at the top right.'}</p></li>
  <li><p>Press <b>Load unpacked</b> and pick the new <b>sparrow-sync</b> folder.</p></li></ol><p class="say" id="helperstate" role="status">Waiting for the helper. This page notices by itself.</p><button class="btn" data-do="cancel">Close</button></div>`;
  modal.showModal();
}
document.addEventListener('sparrow-helper', () => { const p = $('#helperstate'); if (p && helperOn()) p.outerHTML = `<p class="say"><b>Sync is ready.</b></p><button class="btn main" data-do="resync">${wantSync ? 'Start syncing' : 'Done'}</button>`; });
// The helper read a page: show it here right away, even while the permit page is still in front.
document.addEventListener('sparrow-synced', guard(async e => {
  const r = JSON.parse(e.detail); if (r.down) { kept.delete(openedId); openedId = null; await reload(); if (view() === 'leads') list(); return toast(`${r.down}'s permit site is down right now. Sparrow will say when it is back.`); }
  if (r.opened) { openedId = r.opened; kept.add(r.opened); if (view() === 'leads') list(); return; }
  if (r.allDone) return toast('Every city is done');
  if (r.failed) openedId = null;
  if (r.error) throw new Error(r.error);
  await reload();
  if (r.saved) { justSynced(r.leadId); kept.add(r.leadId); if (openedId === r.leadId) openedId = null; }
  if (view() === 'leads') list(); else if (!main.contains(document.activeElement)) render();
  if (r.saved && !document.hasFocus()) $('.lead.synced')?.scrollIntoView({ block: 'center' });
  if (r.added) return toast(`${r.added} new ${r.added === 1 ? 'permit' : 'permits'} added`);
  if (drawer.open && openId === r.leadId && !$('#lnote')?.value) drawLead();
  if (r.list) { if (modal.open) repLine(`${r.list.city}: ${r.list.count} ${r.list.count === 1 ? 'permit' : 'permits'} read, ${r.list.added} new.`); toast(`${r.list.city}: ${r.list.added} new ${r.list.added === 1 ? 'permit' : 'permits'} added`); }
  else if (r.saved) { const l = lead(r.leadId), c = l && bestContact(l); toast(r.reach ? `Synced ${(c && applicantOf(l)?.name) || c?.name || c?.company || 'the contact'}${c?.phone ? `, ${c.phone}` : ''}` : 'Synced, but this permit shows no phone or email'); }
}));

let map;
function list() {
  if (!$('#list')) return;
  store.set('filters', filters);
  const base = S.all.filter(l => match(l, filters, true)), n = k => base.filter(l => l.stage === k).length, f = filters;
  const rows = base.filter(l => f.stage === 'all' || l.stage === f.stage).sort(SORT[f.sort] || SORT.score);
  $('#stages').innerHTML = seg('stage', f.stage, [['all', 'All', base.length], ['awarded', 'Approved', n('awarded')], ['upcoming', 'Waiting', n('upcoming')]]);
  $('#banner').innerHTML = banner(); $('#cities').innerHTML = cityStrip();
  const on = f.work.length + ['min', 'prop', 'has', 'days', 'city'].filter(k => f[k]).length; $('#fcount').textContent = on ? ` (${on})` : '';
  const b = $('#scanbtn'); b.disabled = S.scan.running; b.title = S.lastScan ? `Last scan ${clock(S.lastScan.at)}` : ''; $('span', b).textContent = S.scan.running ? 'Scanning' : 'Scan now';
  if (map) { map.remove(); map = null; }
  needIds = rows.filter(l => !ready1(l) && !crm(l.id).dnc && l.detail !== 'done' && !noPhones(l) && !sheet(l)).map(l => l.id); bareIds = needIds.filter(id => id !== openedId && !isDown(lead(id)));
  const el = $('#list');
  if (!rows.length) { el.innerHTML = `<div class="empty"><h2>${S.scan.running ? 'Looking for permits' : S.all.length ? 'Nothing matches' : 'No permits yet'}</h2><p class="mid">${S.scan.running ? 'Leads show up here as each permit office is read.' : S.all.length ? 'Try the other tab, or clear a filter.' : S.lastScan ? 'The last scan found no permits here. Settings shows which cities Sparrow can read.' : 'Run a scan to pull in permits near you.'}</p>${S.scan.running ? '' : S.all.length ? '<button class="btn" data-do="clear">Clear filters</button>' : S.lastScan ? '<a class="btn main" href="#setup">Check permit offices</a>' : '<button class="btn main" data-do="scan">Scan now</button>'}</div>`; return; }
  if (layout === 'map') { el.innerHTML = '<div id="map"></div>'; return drawMap(rows); }
  const ready = rows.filter(l => ready1(l) && !kept.has(l.id)), bare = rows.filter(l => !ready1(l) || kept.has(l.id)), left = bare.filter(l => !ready1(l)).length;
  shownBare = Math.max(shownBare, Math.min(bare.length, bare.findIndex(l => l.id === bareIds[0]) + 4));
  const more = (n, all, k) => all.length > n ? `<p style="text-align:center;margin-top:20px"><button class="btn" data-do="${k}">Show more (${all.length - n} left)</button></p>` : '';
  // Approved jobs get their own section on top. Any other sort order is one plain list.
  const split = f.sort === 'approved' && f.stage === 'all', yes = split ? ready.filter(l => l.stage === 'awarded') : [], wait = split ? ready.filter(l => l.stage !== 'awarded') : [];
  const part = (t, say, all, n, k) => all.length ? `<section class="group-s"><div><h2>${t} (${all.length.toLocaleString('en-US')})</h2><p class="sm mid">${say}</p></div>${leadRows(all.slice(0, n))}${more(n, all, k)}</section>` : '';
  el.innerHTML = `${split ? part('Approved', 'Cleared to start, with the person who applied. The newest approvals are on top.', yes, shown, 'more') + part('Waiting for approval', 'Filed, and still with the city.', wait, shownWait, 'moreWait') : ready.length ? `${leadRows(ready.slice(0, shown))}${more(shown, ready, 'more')}` : ''}${bare.length ? `<section class="${ready.length ? 'nocontact' : ''}"><div class="bar"><div><h2>Applicant or number still missing (${left.toLocaleString('en-US')})</h2><p class="sm mid">Approved ones are first here too. Pick a city, then press Next permit on each page. The person who applied fills in here, and on the rest of their company\'s permits.</p></div></div>${cityButtons()}${leadRows(bare.slice(0, shownBare))}${more(shownBare, bare, 'moreBare')}</section>` : ''}`;
}
// The map is drawn from street data that ships with Sparrow (Treasure Valley), with online street tiles on top where they load.
let baseMap;
const TOWNS = [['Boise', 43.615, -116.202, 1], ['Meridian', 43.612, -116.392, 1], ['Nampa', 43.578, -116.56, 1], ['Caldwell', 43.663, -116.687, 1], ['Eagle', 43.695, -116.354], ['Star', 43.692, -116.493], ['Kuna', 43.492, -116.42], ['Middleton', 43.707, -116.62], ['Garden City', 43.652, -116.267], ['Emmett', 43.873, -116.499], ['Melba', 43.375, -116.53], ['Parma', 43.785, -116.943], ['Wilder', 43.677, -116.912], ['Homedale', 43.618, -116.934], ['Marsing', 43.545, -116.813], ['Horseshoe Bend', 43.914, -116.198]];
const points = a => { let y = 0, x = 0; const o = []; for (let i = 0; i < a.length; i += 2) o.push([(y += a[i]) / 1e4, (x += a[i + 1]) / 1e4]); return o; };
async function tiles(m) {
  if (!preview) L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
  m.attributionControl.setPrefix(false);
  m.createPane('base').style.zIndex = 150; // sits under the tiles
  baseMap ||= fetch('map-id.json').then(r => r.json()).catch(() => { baseMap = null; });
  const g = await baseMap; if (!g || !m.getContainer().isConnected) return;
  const renderer = L.canvas({ pane: 'base', padding: .3 }), at = { pane: 'base', renderer, interactive: false, smoothFactor: 1 };
  L.polygon(g.water.map(points).map(p => [p]), { ...at, stroke: false, fillColor: '#a9cdf0', fillOpacity: 1 }).addTo(m);
  L.polyline(g.river.map(points), { ...at, color: '#a9cdf0', weight: 2.5 }).addTo(m);
  const roads = [['minor', '#ffffff', 1.2, 3], ['main', '#ffffff', 2, 5], ['hwy', '#f2b84b', 2.6, 6]].map(([k, color, thin, wide]) => ({ thin, wide, k, edge: k === 'hwy' ? null : L.polyline(g[k].map(points), { ...at, color: '#c9cfd4', weight: thin + 1 }).addTo(m), line: L.polyline(g[k].map(points), { ...at, color, weight: thin }).addTo(m) }));
  const size = () => { const z = m.getZoom(), big = z >= 13; for (const x of roads) { const w = big ? x.wide : z < 10 ? x.thin * .6 : x.thin; x.line.setStyle({ weight: w, opacity: x.k === 'minor' && z < 11 ? 0 : 1 }); x.edge?.setStyle({ weight: w + (z < 10 ? .5 : 1.4), opacity: x.k === 'minor' && z < 11 ? 0 : 1 }); } };
  size(); m.on('zoomend', size);
  const names = () => m.getContainer().classList.toggle('far', m.getZoom() < 10); names(); m.on('zoomend', names);
  if (preview) { for (const [n, y, x, big] of TOWNS) L.marker([y, x], { interactive: false, keyboard: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="town ${/Garden|Middleton/.test(n) ? 'close' : ''} ${big ? 'big' : ''}">${n}</div>` }) }).addTo(m); m.attributionControl.addAttribution(g.credit); }
}
const ring = (p, r) => L.circle([p.lat, p.lng], { radius: r * 1609.34, color: '#0b60df', weight: 2.5, fillColor: '#0b60df', fillOpacity: .07, interactive: false });
const box = (p, r) => L.latLng(p.lat, p.lng).toBounds(r * 2 * 1609.34);
function drawMap(rows) {
  const p = S.settings.place; map = L.map('map', { scrollWheelZoom: true, maxZoom: 18 });
  map.fitBounds(box(p, S.settings.radius)); tiles(map); ring(p, S.settings.radius).addTo(map);
  rows.slice(0, 800).forEach((l, i) => {
    // City-level locations would stack on one spot, so fan them out a little.
    const j = l.approx ? .0035 : 0, at = [l.lat + Math.sin(i * 2.4) * j * (i % 5 + 1) / 3, l.lng + Math.cos(i * 2.4) * j * (i % 5 + 1) / 3];
    L.marker(at, { title: titleOf(l), alt: titleOf(l), icon: L.divIcon({ className: '', html: `<div class="pin ${l.stage}"></div>`, iconSize: [18, 18], iconAnchor: [9, 20] }) }).on('click', () => openLead(l.id)).addTo(map);
  });
}
const clock = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : ago(new Date(t).toISOString()); };

// ---------- one lead ----------
const ROLE = { contractor: 'Contractor', applicant: 'Applicant', owner: 'Owner', architect: 'Architect or engineer', added: 'Added by you' };
let draft;
function openLead(id, kind) {
  if (!drawer.open) { drawer.showModal(); try { history.pushState({ d: 1 }, ''); } catch { /* embedded */ } }
  openId = id; draft = { kind: kind || 'call', outcome: '', fu: undefined }; drawLead(); drawer.scrollTop = 0;
  if (kind) setTimeout(() => $('.log', drawer)?.scrollIntoView({ block: 'center' }), 60);
  if (lead(id)?.detail === 'pending') api('POST', 'enrich', { leadId: id }).then(async () => { const n = $('#lnote')?.value; await reload(); if (openId === id) { drawLead(); if (n) $('#lnote').value = n; } if (view() === 'leads') list(); }).catch(async () => { await reload().catch(() => {}); if (openId !== id) return; if (lead(id)?.detail !== 'pending') return drawLead(); const e = $('#fetching'); if (e) e.textContent = 'Could not open the permit page. Use the official record link below.'; });
}
const quick = () => [['', 'None'], [today(1), 'Tomorrow'], [today(3), '3 days'], [today(7), '1 week'], [today(14), '2 weeks'], [today(30), '1 month']];
function logForm(id) {
  const o = draft.kind === 'email' ? ['emailed', 'interested', 'callback', 'notinterested', 'quoted', 'won', 'note'] : ['noanswer', 'voicemail', 'interested', 'callback', 'notinterested', 'quoted', 'won', 'wrong', 'note'];
  const fu = draft.fu ?? crm(id).followUp ?? '';
  return `<h2>${draft.kind === 'email' ? 'How did the email go?' : 'How did the call go?'}</h2><div class="wrap">${o.map(k => `<button class="pick" data-out="${k}" aria-pressed="${draft.outcome === k}">${k === 'note' ? 'Just a note' : OUTCOMES[k][0]}</button>`).join('')}</div>
  <label class="f">What they said<textarea id="lnote" placeholder="Needs a 20-yard on site by the 10th, call before noon"></textarea></label>
  <h3>Follow up</h3><div class="wrap">${quick().map(([d, t]) => `<button class="pick" data-fu="${d}" aria-pressed="${fu === d}">${t}</button>`).join('')}<input type="date" id="fudate" aria-label="Pick a follow-up date" min="${today()}" value="${esc(fu)}" style="width:auto"></div>
  <button class="btn main" data-do="log">Save</button>`;
}
// Some cities let people open a permit page but not software. Then the person opens it and pastes what they see.
const pasteBox = (l, cs) => preview || sheet(l) || !/^https:/.test(l.link || '') || l.detail === 'pending' || cs.some(k => k.phone || k.email) ? '' : `<div class="say stack"><p>${l.detail === 'manual' ? `${esc(l.sourceName)} only lets people open its permit pages, so Sparrow can't read this one for you.` : 'The phone or email may be on the permit page.'} Press Sync, or open it, select all, copy, and paste here.</p><div class="row"><a class="btn" href="${esc(l.link)}" target="_blank" rel="noopener">Open permit page</a></div><textarea id="ptext" aria-label="Pasted permit page" placeholder="Paste the permit page here"></textarea></div>`;
function drawLead() {
  const l = lead(openId); if (!l) return drawer.close();
  const c = crm(l.id), cs = contactsOf(l), b = bestContact(l), acts = S.activities.filter(a => a.leadId === l.id);
  const rows = [['Permit number', l.no], ['Permit type', l.type], ['Status', l.status], ['Filed', l.applied && `${l.applied} (${ago(l.applied)})`], ['Approved', l.stage !== 'awarded' ? 'Not yet' : l.issued ? `${l.issued} (${ago(l.issued)})` : l.approvedSeen ? `${approvedText(l).slice(9)}. The city does not list the exact day` : 'Yes. The city does not list the day'], ['Job value', l.value && '$' + Math.round(l.value).toLocaleString()], ['Size', l.sqft && `${Math.round(l.sqft).toLocaleString()} sq ft`], ['Use', l.use], ['Address', where(l) + (l.zip ? ` ${l.zip}` : '')], ['Related permits', l.related?.slice(0, 6).join('; ')], ['Source', l.sourceName]].filter(r => r[1]);
  drawer.innerHTML = `<div class="dh"><button class="btn" data-do="close">${I.x}Close</button><label class="row sm"><span class="mid">Stage</span><select id="status" style="width:auto">${Object.entries(PIPELINE).map(([k, t]) => `<option value="${k}" ${c.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
  <div class="db"><section><div class="row">${timeChip(l)}${l.stage === 'awarded' ? '' : '<span class="chip">Waiting for approval</span>'}${l.tags.map(t => `<span class="chip">${WORK[t][0]}</span>`).join('')}${c.dnc ? '<span class="chip due">Do not contact</span>' : ''}</div>
  <h1 class="big">${esc(titleOf(l))}</h1><p class="mid">${esc(where(l))}, ${l.approx ? 'about ' : ''}${Math.max(1, Math.round(l.dist))} mi away${l.value ? `. <b style="color:var(--ink)">${money(l.value)} job</b>` : ''}</p>
  <ul class="why">${l.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul></section>
  <section><h2>Who to contact</h2>${l.detail === 'pending' ? '<p class="say sm" id="fetching">Opening the permit page to get the contact…</p>' : ''}
  ${cs.map((k, i) => `<div class="contact"><div><b>${esc(k.name || k.company)}</b> <span class="mid sm">${ROLE[k.role]}</span>${k.name && k.company ? `<div class="mid">${esc(k.company)}</div>` : ''}${k.phone ? `<div class="ph">${k.phone}</div>${k.borrowed ? '<div class="mid sm">From another permit by this company</div>' : k.looked ? '<div class="mid sm">You looked this up</div>' : ''}` : ''}${k.email ? `<div>${esc(k.email)}</div>` : ''}${!k.phone && !k.email ? '<div class="mid sm">No phone or email on the permit</div>' : ''}</div>${c.dnc || (!k.phone && !k.email) ? '' : `<div class="act">${k.phone ? `<a class="btn main" href="${tel(k)}" data-reach="call" data-id="${esc(l.id)}">${I.call}Call</a>` : ''}${k.email ? `<a class="btn ${k.phone ? '' : 'main'}" href="${esc(mailto(l, k))}" data-reach="email" data-id="${esc(l.id)}">${I.mail}Email</a>` : ''}</div>`}</div>`).join('') || (l.detail === 'pending' || l.detail === 'manual' ? '' : '<p class="mid">The city did not list a contact on this permit.</p>')}
  ${pasteBox(l, cs)}
  <div class="row">${preview || c.dnc || contactsOf(l).some(k => k.phone && !k.borrowed && !k.looked) ? '' : `<button class="btn main" data-sync="${esc(l.id)}">${I.sync}${noPhones(l) ? 'Open permit' : 'Sync contact'}</button>`}<button class="btn" data-do="contact">Add phone or email</button></div></section>
  ${c.dnc || !cs.some(k => k.phone) ? '' : `<section><h2>What to say</h2><p class="say">${esc(fill(`Hi, is this {first}? This is {me} with {company}. I saw the ${l.planned ? 'plans' : 'permit'} for {address} and wanted to ask: do you have {service} lined up for that job yet?`.replace('is this {first}', b?.name ? 'is this {first}' : 'how are you'), l, b))}</p></section>`}
  <section class="log" id="log">${logForm(l.id)}</section>
  <section><h2>History</h2>${acts.length ? `<ul class="tl">${acts.map(a => `<li><b>${OUTCOMES[a.outcome]?.[0] || 'Note'}</b> <span class="mid sm">${new Date(a.ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>${a.note ? `<p>${esc(a.note)}</p>` : ''}${a.followUp ? `<p class="sm mid">Follow up ${niceDay(a.followUp)}</p>` : ''}</li>`).join('')}</ul>` : '<p class="mid">Nothing logged yet. Calls, emails and notes you save show up here.</p>'}</section>
  <section><h2>Permit</h2>${l.desc && l.desc.length > 120 ? `<p>${esc(l.desc)}</p>` : ''}<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div class="row">${/^https:/.test(pageOf(l) || '') ? `<a class="btn" href="${esc(pageOf(l))}" target="_blank" rel="noopener">Official record</a>` : ''}<a class="btn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(l.planned ? `${l.lat},${l.lng}` : where(l) + ' ' + (l.zip || ''))}" target="_blank" rel="noopener">${I.pin}Directions</a></div></section>
  <section class="row"><button class="link" data-do="dnc">${c.dnc ? 'Allow contact again' : 'Mark do not contact'}</button><button class="link mid" data-do="hide">${c.hidden ? 'Show in leads again' : 'Hide this lead'}</button></section></div>`;
}
const patch = async (id, b) => { S.crm[id] = await api('PATCH', 'crm', { leadId: id, ...b }); hydrate(S); };
const refresh = () => { nav(); view() === 'leads' ? list() : render(); };

// ---------- outreach ----------
const lastAct = id => S.activities.find(a => a.leadId === id);
const TABS = { all: ['Everyone', () => true], noans: ['No answer', c => !c.answered], ans: ['Answered', c => c.answered], int: ['Interested', c => ['interested', 'quoted'].includes(c.status)], won: ['Won', c => c.status === 'won'], lost: ['Not a fit', c => c.status === 'lost'] };
function outreachView() {
  const all = S.all.filter(l => touched(crm(l.id))).sort((a, b) => (crm(b.id).lastContact || 0) - (crm(a.id).lastContact || 0)), rows = all.filter(l => TABS[outTab][1](crm(l.id)));
  main.innerHTML = `<div class="top"><div class="bar"><h1 class="grow">Outreach</h1>${seg('outView', outView, [['table', 'List'], ['board', 'Pipeline']])}${all.length && !preview ? '<button class="btn" data-do="csv">Export</button>' : ''}</div>${outView === 'table' ? `<div>${seg('outTab', outTab, Object.entries(TABS).map(([k, [t, fn]]) => [k, t, all.filter(l => fn(crm(l.id))).length]))}</div>` : ''}</div>` +
  (!all.length ? '<div class="empty"><h2>No one contacted yet</h2><p class="mid">Call or email someone from Leads and save how it went. Everyone you reach out to is kept here with your notes.</p><a class="btn main" href="#leads">Go to leads</a></div>'
    : outView === 'board' ? `<div class="board">${Object.entries(PIPELINE).filter(([k]) => k !== 'new').map(([k, t]) => { const r = all.filter(l => crm(l.id).status === k), v = r.reduce((s, l) => s + (l.value || 0), 0); return `<div class="lane"><div><h3>${t} <span class="mid">${r.length}</span></h3>${v ? `<span class="sm mid">${money(v)} in jobs</span>` : ''}</div>${r.map(l => `<article class="card"><button class="open" data-open="${esc(l.id)}">${esc(titleOf(l))}</button><span class="sm mid">${esc(bestContact(l)?.name || bestContact(l)?.company || where(l))}</span><select data-move="${esc(l.id)}" aria-label="Move to">${Object.entries(PIPELINE).filter(([x]) => x !== 'new').map(([x, n]) => `<option value="${x}" ${x === k ? 'selected' : ''}>${n}</option>`).join('')}</select></article>`).join('')}</div>`; }).join('')}</div>`
    : rows.length ? `<table class="tbl"><thead><tr><th>Who</th><th>Last result</th><th>Follow up</th><th>Last note</th></tr></thead><tbody>${rows.map(l => { const c = crm(l.id), k = bestContact(l), a = lastAct(l.id), n = S.activities.find(x => x.leadId === l.id && x.note); return `<tr data-open="${esc(l.id)}"><td><button class="link" style="padding:0" data-open="${esc(l.id)}">${esc(k?.name || k?.company || where(l))}</button><div class="sm mid">${esc(titleOf(l).slice(0, 80))}</div>${k?.phone ? `<div class="sm">${k.phone}</div>` : ''}</td><td><span class="chip ${c.status === 'won' ? 'won' : c.answered ? 'hot' : ''}">${OUTCOMES[a?.outcome]?.[0] || PIPELINE[c.status]}</span><div class="sm mid">${c.lastContact ? clock(c.lastContact) : ''}</div></td><td class="nowrap">${c.followUp ? `<span class="chip ${c.followUp <= today() ? 'due' : ''}">${niceDay(c.followUp)}</span>` : ''}</td><td class="sm">${esc(n?.note?.slice(0, 160) || '')}</td></tr>`; }).join('')}</tbody></table>` : '<div class="empty"><p class="mid">No one in this group.</p></div>');
}
function followView() {
  const rows = S.all.filter(l => crm(l.id).followUp && !crm(l.id).dnc).sort((a, b) => crm(a.id).followUp.localeCompare(crm(b.id).followUp)), t = today(), wk = today(7);
  const G = [['Overdue', d => d < t], ['Today', d => d === t], ['Next 7 days', d => d > t && d <= wk], ['Later', d => d > wk]];
  const ok = S.all.filter(justOk).sort(byApproval), okPart = ok.length ? `<section class="group-s"><div><h2>Approved since you last talked (${ok.length})</h2><p class="sm mid">They are cleared to start, so this is a good day to call again.</p></div>${leadRows(ok)}</section>` : '';
  main.innerHTML = `<div class="top"><h1>Follow-ups</h1></div>` + okPart + (!rows.length && ok.length ? '' : rows.length ? G.map(([n, fn]) => { const r = rows.filter(l => fn(crm(l.id).followUp)); return r.length ? `<h2 class="group">${n} <span class="mid">${r.length}</span></h2>${r.map(l => { const k = bestContact(l), a = S.activities.find(x => x.leadId === l.id && x.note); return `<div class="fu"><div><button class="link" style="padding:0" data-open="${esc(l.id)}">${esc(k?.name || k?.company || where(l))}</button> <span class="chip ${crm(l.id).followUp <= t ? 'due' : ''}">${niceDay(crm(l.id).followUp)}</span><div class="mid sm">${esc(titleOf(l))}</div>${a ? `<div class="sm">You wrote: ${esc(a.note.slice(0, 160))}</div>` : ''}</div><div class="row">${k?.phone ? `<a class="btn main" href="${tel(k)}" data-reach="call" data-id="${esc(l.id)}">${I.call}Call</a>` : ''}<button class="btn" data-done="${esc(l.id)}">Done</button></div></div>`; }).join('')}` : ''; }).join('')
    : '<div class="empty"><h2>Nothing to follow up on</h2><p class="mid">When someone says to call back later, pick a date as you save the call. They will be waiting here on that day.</p></div>');
}

// ---------- settings ----------
const RADII = [10, 40, 100];
const shortDay = d => new Date(d + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const stale = c => !c.newest || Date.now() - Date.parse(c.newest) > 14 * DAY;
function coverRow(c) {
  const land = [c.county && `${c.county} permits around ${c.city}`, c.plans && 'new developments'].filter(Boolean).join(' and '), daily = land && `${land[0].toUpperCase()}${land.slice(1)} are scanned daily`;
  const [chip, cls, text] = c.how === 'auto' ? ['Scanned daily', 'start', `${c.count == null ? 'Not scanned yet' : `${c.count} permits at the last scan`}${c.feed && c.newest ? `, up to ${shortDay(c.newest)}` : ''}${c.manualContact ? '. You open the permit page to get the contact' : ''}`]
    : c.how === 'error' ? ['Problem', 'due', c.note] : c.how === 'report' ? ['You add them', 'hot', `${c.newest ? `Permits up to ${shortDay(c.newest)}${stale(c) ? '. Time for newer ones' : ''}` : 'None added yet'}${daily ? `. ${daily}` : ''}`]
    : c.how === 'part' ? ['Partly', 'hot', [c.note, daily].filter(Boolean).join('. ')] : ['Not readable', '', c.note];
  return `<div class="src"><div><b>${esc(c.name)}</b> <span class="chip ${cls}">${chip}</span><div class="sm mid">${c.dist} mi. ${esc(text)}</div></div>${c.how === 'report' ? `<button class="btn ${stale(c) ? 'main' : ''}" data-report="${esc(c.report)}">Add permits</button>` : c.ask ? `<button class="btn" data-ask="${esc(c.city)}">Ask for permits</button>` : ''}</div>`;
}
// Permit lists are public records, so a closed website is not the end of the road: the city has to answer a request.
const askText = c => `Hello,\n\nUnder the Idaho Public Records Act, please send me a list of building permits applied for and issued by the City of ${c.city} in the last 60 days. A spreadsheet or PDF is fine.\n\nPlease include, where you have it: permit number, date applied, date issued, status, job address, description of work, job value, and the contractor or applicant name, phone and email.\n\nIf you already make a regular permit report, could you add me to the ${c.often || 'monthly'} email list, or tell me where it is posted?\n\nThank you,\n${S.settings.me || '[your name]'}${S.settings.company ? `\n${S.settings.company}` : ''}`;
function askCity(city) {
  const c = S.coverage.find(x => x.city === city);
  modal.innerHTML = `<div class="mb"><h2>Ask ${esc(city)} for its permits</h2><p>${esc(c.note)}. Permits are public records, so you can ask the city to send them. Here is the request, ready to go.</p><textarea id="asktext" aria-label="Request" style="min-height:260px">${esc(askText(c))}</textarea><div class="row"><button class="btn main" data-do="copyask">Copy request</button><a class="btn" href="${esc(c.ask)}" target="_blank" rel="noopener">${/google/.test(c.ask) ? 'Find its reports' : 'Open city page'}</a><button class="btn" data-do="cancel">Close</button></div></div>`;
  modal.showModal();
}
function setupView() {
  const s = S.settings, l = S.lastScan, cov = S.coverage, known = cov.filter(c => c.how !== 'none'), none = cov.filter(c => c.how === 'none'), spot = `${s.place.lat},${s.place.lng},${s.radius}`;
  const srcs = S.sources.filter(x => x.kind !== 'report' && miles(x.lat, x.lng, s.place.lat, s.place.lng) <= s.radius), can = known.filter(c => ['auto', 'report', 'part'].includes(c.how)).length;
  main.innerHTML = `<div class="top"><h1>Settings</h1><div id="banner">${S.scan.running ? banner() : ''}</div></div><div class="set"><div class="stack" style="gap:34px">
  <section><h2>Search radius</h2><div class="radii" role="group" aria-label="Search radius">${RADII.map(r => `<button data-radius="${r}" aria-pressed="${r === s.radius}"><b>${r}</b> miles</button>`).join('')}</div>
  <div class="row"><span>Measured from <b>${esc(s.place.name)}</b></span><button class="link" data-do="area">Change center</button></div>
  <p class="sm mid">Sparrow only contacts permit offices inside this circle, and keeps this radius until you change it.</p></section>
  <section><h2>Daily scan</h2><p>${S.scan.running ? 'Scanning now.' : `Runs by itself once every 24 hours. ${l ? `Next one: ${new Date(Math.max(S.nextScan, Date.now())).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.` : 'The first one starts within a minute.'}`}</p>
  ${l ? `<p class="sm mid">Last scan ${clock(l.at)}: read ${l.ok} of ${l.tried} permit offices, ${l.added} new.</p>` : ''}${l && l.spot !== spot && !S.scan.running ? '<p class="say sm">This area has not been scanned yet. The next daily scan will cover it, or scan now.</p>' : ''}
  <div><button class="btn main" data-do="scan" ${S.scan.running ? 'disabled' : ''}>${I.scan}${S.scan.running ? 'Scanning' : 'Scan now'}</button></div>
  ${!preview && 'Notification' in window ? `<label class="c"><input type="checkbox" id="notif" ${store.get('notify') && Notification.permission === 'granted' ? 'checked' : ''}>Alert me on this device while Sparrow is open</label>` : ''}</section>
  <section><h2>Your business</h2><label class="f">What you sell<select data-s="service">${Object.entries(SERVICES).map(([k, [t]]) => `<option value="${k}" ${k === s.service ? 'selected' : ''}>${t}</option>`).join('')}</select></label><p class="sm mid">Puts the jobs most likely to need you at the top.</p>
  <label class="f">Company name<input data-s="company" value="${esc(s.company)}" autocomplete="organization"></label><label class="f">Your name<input data-s="me" value="${esc(s.me)}" autocomplete="name"></label></section>
  <section><h2>Email you send</h2><label class="f">Subject<input data-s="emailSubject" value="${esc(s.emailSubject || SUBJECT)}"></label><label class="f">Message<textarea data-s="emailBody" style="min-height:210px">${esc(s.emailBody || BODY)}</textarea></label><p class="sm mid">Sparrow fills in {first}, {address}, {work}, {service}, {me} and {company}. US rules for sales email call for your mailing address and an easy way to opt out, so add both.</p></section></div>
  <div class="stack" style="gap:34px"><section><h2>Cities within ${s.radius} miles</h2><p>${mainCities().length ? `The main Treasure Valley cities come first. ` : ''}Sparrow gets all or some permits for <b>${can} of ${cov.length}</b> places.</p><div>${[...mainCities(), ...known.filter(c => !mainCities().includes(c))].map(coverRow).join('')}</div>
  ${none.length ? `<details><summary>${none.length} more with no permit site Sparrow knows of</summary><p class="sm mid" style="margin-top:8px">${none.map(c => esc(c.city)).join(', ')}. If one of them has an online permit search, add its address below.</p></details>` : ''}</section>
  <section><h2>Permit offices scanned</h2><div>${srcs.map(x => `<div class="src"><div><b>${esc(x.name)}</b><div class="sm" style="color:${x.error ? 'var(--bad)' : 'var(--mid)'}">${x.off ? 'Off' : x.error ? esc(x.error) : x.lastOk ? `${x.count} permits, read ${clock(x.lastAt)}` : 'Not read yet'}</div></div><div class="row">${x.custom ? `<button class="link mid" data-rmsrc="${esc(x.id)}">Remove</button>` : ''}<button class="btn" data-src="${esc(x.id)}" data-off="${x.off ? '' : 1}">${x.off ? 'Turn on' : 'Turn off'}</button></div></div>`).join('') || '<p class="mid">None yet. They show up after the first scan.</p>'}</div>${(l?.notes || []).map(n => `<p class="sm" style="color:var(--bad)">${esc(n)}</p>`).join('')}
  <form id="addsrc" class="stack"><label class="f">Add a permit office by web address<input name="url" type="url" required placeholder="https://permits.yourcity.gov/CitizenAccess/"></label><p class="sm mid">Works with Accela, Socrata and ArcGIS sites that allow software.</p><button class="btn">Add office</button></form></section></div></div>`;
}
function reportModal(key) {
  const src = S.sources.find(x => x.report === key), c = S.coverage.find(x => x.report === key), on = helperOn();
  reportCity = src.city;
  modal.innerHTML = `<div class="mb"><h2>Add ${esc(src.city)} permits</h2><p>${esc(src.city)}'s site only opens for people, so you open it and Sparrow reads what you see.</p>
  ${src.newest ? `<p class="sm mid">You have permits up to ${shortDay(src.newest)}.</p>` : ''}
  <section class="stack"><h3>From the city's site</h3><p>${src.pdf ? src.open ? 'Sparrow opens the page where the city lists its reports, and shows you what to press.' : 'Sparrow opens the reports page and shows you what to press, newest report first.' : 'Search the last few weeks there. Sparrow adds each list of permits as it shows.'}</p>
  <div class="row"><button class="btn main" data-city="${esc(src.city)}">Open ${esc(src.city)}'s permits</button></div>
  ${on ? '' : `<p class="sm mid">This way needs the Sync helper. <button class="link" data-do="helper">Set it up</button></p>`}</section>
  <section class="stack"><h3>From a file</h3><label class="f">Add PDFs you saved<input type="file" id="pdf" accept="application/pdf,.pdf" multiple></label>
  ${src.byLink ? `<form id="replink" class="stack"><label class="f">Or paste the PDF's web address<input name="url" type="url" required placeholder="https://meridiancity.org/media/…pdf"></label><button class="btn">Read this link</button></form>` : ''}</section>
  <div id="repout" role="status" class="stack"></div><div class="row"><button class="btn" data-do="cancel">Close</button>${c?.ask ? `<button class="link" data-ask="${esc(src.city)}">Ask the city to send them</button>` : ''}</div></div>`;
  modal.showModal();
}
let reportCity = '';
const repLine = (t, bad) => { const p = document.createElement('p'); p.textContent = t; p.className = bad ? '' : 'say'; if (bad) p.style.color = 'var(--bad)'; $('#repout')?.append(p); return p; };
async function addReports(jobs) {
  for (const [name, run] of jobs) {
    const p = repLine(`Reading ${name}`);
    try { const r = await run(); p.textContent = `${r.city}: ${r.count} permits, ${shortDay(r.from)} to ${shortDay(r.to)}. ${r.added} new.${Date.now() - Date.parse(r.to) > 180 * DAY ? ' These are over 6 months old, so they stay out of Leads. Look for a newer report.' : ''}`; }
    catch (e) { p.className = ''; p.style.color = 'var(--bad)'; p.textContent = `${name}: ${e.message}`; }
  }
  await reload(); render();
}
async function sendPdf(file) {
  if (preview) throw new Error('This preview is a snapshot. The full app does this.');
  const r = await fetch(`/api/report?name=${encodeURIComponent(file.name)}&city=${encodeURIComponent(reportCity)}`, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: file }), j = await r.json();
  if (!r.ok) throw new Error(j.error); return j;
}

// ---------- area picker ----------
let area, amap, acirc;
function areaModal() {
  area = { place: S.settings.place, radius: S.settings.radius };
  modal.innerHTML = `<div class="mb"><h2>Your area</h2><label class="f">City or ZIP<input id="place" autocomplete="off" placeholder="Start typing a city or ZIP" value="${esc(area.place?.name || '')}"></label><div class="opts" id="opts" hidden></div>${'geolocation' in navigator && !preview ? '<button class="link" data-do="locate">Use my current location</button>' : ''}<div id="areamap" aria-label="Map of your area"></div><p class="sm mid">Drag the map to look around. Tap a spot, or drag the blue dot, to move your center.</p>
  <div class="radii" role="group" aria-label="Radius">${RADII.map(r => `<button type="button" data-arad="${r}" aria-pressed="${r === area.radius}"><b>${r}</b> miles</button>`).join('')}</div><div class="row"><button class="btn main grow" data-do="setarea">Save and scan</button><button class="btn" data-do="cancel">Cancel</button></div></div>`;
  modal.showModal(); amap = L.map('areamap', { maxZoom: 17 }); drawArea(); tiles(amap); amap.on('click', e => moveTo(e.latlng));
}
const moveTo = guard(async ({ lat, lng }) => { const [p] = await api('GET', `places?lat=${lat}&lng=${lng}`); if (p) pick(p, true); });
function drawArea(stay) {
  acirc?.remove(); acirc = null; if (!area.place) return amap.setView([39.5, -98], 3);
  if (!stay) amap.fitBounds(box(area.place, area.radius));
  const dot = L.marker([area.place.lat, area.place.lng], { draggable: true, title: 'Drag to move your center', icon: L.divIcon({ className: '', html: '<div class="center"></div>', iconSize: [26, 26] }) }).on('dragend', e => moveTo(e.target.getLatLng()));
  acirc = L.layerGroup([ring(area.place, area.radius), dot]).addTo(amap);
}
function pick(p, stay) { area.place = p; $('#place').value = p.name; $('#opts').hidden = true; drawArea(stay); }
modal.addEventListener('close', () => { amap?.remove(); amap = null; });

function login() {
  modal.innerHTML = '<form class="mb" id="login"><div class="brand" style="padding:0"><img src="logo.svg" alt="">Sparrow</div><label class="f">Password<input type="password" name="password" autocomplete="current-password" required autofocus></label><button class="btn main">Sign in</button></form>';
  if (!modal.open) modal.showModal();
}
function ask(title, html, onOk, ok = 'Save') { modal.innerHTML = `<form class="mb" id="ask"><h2>${title}</h2>${html}<div class="row"><button class="btn main">${ok}</button><button type="button" class="btn" data-do="cancel">Cancel</button></div></form>`; modal.showModal(); $('#ask').onsubmit = guard(async e => { e.preventDefault(); await onOk(Object.fromEntries(new FormData(e.target))); modal.close(); }); }

// ---------- scanning ----------
function watch() {
  clearTimeout(poll);
  poll = setTimeout(async () => {
    try {
      const was = S.scan.running, doneBefore = S.scan.done, r = await api('GET', 'status'), newer = r.lastScan?.at !== S.lastScan?.at;
      S.scan = r.scan;
      if (newer || r.scan.done !== doneBefore) { await reload(); if (view() === 'leads') list(); else if (view() === 'setup' && !main.contains(document.activeElement)) render(); }
      else if (was || r.scan.running) { const b = $('#banner'); if (b) b.innerHTML = banner(); }
      if (newer && (r.lastScan.added || r.lastScan.moved)) announce(r.lastScan);
    } catch { /* offline: try again next time */ }
    watch();
  }, S.scan.running ? 1800 : 60000);
}
async function announce({ added, moved }) {
  const t = [added && `${added} new ${added === 1 ? 'lead' : 'leads'}`, moved && `${moved} just approved`].filter(Boolean).join(', '); toast(t);
  if (store.get('notify') && 'Notification' in window && Notification.permission === 'granted') (await navigator.serviceWorker?.getRegistration())?.showNotification('Sparrow', { body: t, icon: 'icons/192.png' });
}
function csv() {
  const q = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return `"${v.replace(/"/g, '""')}"`; };
  const rows = S.all.filter(l => touched(crm(l.id))).map(l => { const k = bestContact(l) || {}, c = crm(l.id); return [k.name, k.company, k.phone, k.email, PIPELINE[c.status], c.answered ? 'Yes' : 'No', c.followUp, titleOf(l), where(l), l.value, l.no, S.activities.filter(a => a.leadId === l.id && a.note).map(a => a.note).join(' | ')]; });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + [['Name', 'Company', 'Phone', 'Email', 'Stage', 'Answered', 'Follow up', 'Job', 'Address', 'Value', 'Permit', 'Notes'], ...rows].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = `sparrow-outreach-${today()}.csv`; a.click();
}

const DO = {
  syncall: () => startSync({ all: true }), area: areaModal, helper: () => { modal.close(); wantSync = null; helperModal(); }, resync: async () => { modal.close(); if (wantSync) await startSync(wantSync); }, copyext: async () => { await navigator.clipboard.writeText('chrome://extensions'); toast('Copied. Paste it in a new tab.'); }, cancel: () => modal.close(), copyask: async () => { const t = $('#asktext'); t.select(); await navigator.clipboard.writeText(t.value); toast('Copied. Paste it into an email or the city form.'); }, close: () => drawer.close(), csv, more: () => { shown += 40; list(); }, moreWait: () => { shownWait += 40; list(); }, moreBare: () => { shownBare += 24; list(); },
  scan: async () => { S.scan = (await api('POST', 'scan', {})).scan; view() === 'leads' ? list() : render(); watch(); },
  seen: async () => { await api('POST', 'seen', {}); S.seenAt = Date.now(); filters.fresh = false; hydrate(S); render(); },
  fresh: () => { filters = filters.fresh ? { ...filters, fresh: false } : { ...F0, stage: 'all', done: 'all', fresh: true }; render(); },
  clear: () => { filters = { ...F0, stage: filters.stage, sort: filters.sort }; modal.open && modal.close(); render(); },
  save: () => { if (modal.open) modal.close(); ask('Save this search', '<label class="f">Name<input name="name" required maxlength="60" placeholder="Demolition over $50K"></label>', async ({ name }) => { S.settings = await api('PUT', 'settings', { saved: [...S.settings.saved, { name, filters: { ...filters, fresh: false } }] }); render(); }); },
  filters: () => { modal.innerHTML = `<div class="mb"><div class="row"><h2 class="grow">Filters</h2><button class="btn main" data-do="cancel">Show leads</button></div><div class="filters" style="position:static;max-height:none">${filterPanel()}</div></div>`; modal.showModal(); },
  locate: () => navigator.geolocation.getCurrentPosition(guard(async p => { const [x] = await api('GET', `places?lat=${p.coords.latitude}&lng=${p.coords.longitude}`); x ? pick(x) : toast('Sparrow covers US locations only'); }), () => toast('Location is blocked. Type your city instead.')),
  setarea: async () => { if (!area.place) return toast('Pick your city from the list'); await api('PUT', 'settings', area); modal.close(); await reload(); render(); await DO.scan(); },
  contact: () => { const k = crm(openId).contact || {}; ask('Add contact', ['name', 'company', 'phone', 'email'].map(f => `<label class="f">${cap(f)}<input name="${f}" type="${f === 'phone' ? 'tel' : f === 'email' ? 'email' : 'text'}" value="${esc(k[f])}"></label>`).join(''), async v => { await patch(openId, { contact: v }); drawLead(); refresh(); }); },
  log: async () => {
    const note = $('#lnote').value.trim(), id = openId; let o = draft.outcome;
    if (!o && (note || draft.fu !== undefined)) o = 'note';
    if (!o) return toast('Pick what happened first');
    const b = { leadId: id, kind: o === 'note' ? 'note' : draft.kind, outcome: o, note, who: bestContact(lead(id))?.name };
    if (draft.fu !== undefined) b.followUp = draft.fu || null;
    const wasNew = !touched(crm(id)), r = await api('POST', 'activity', b);
    S.crm[id] = r.crm; S.activities.unshift(r.activity); draft = { kind: 'call', outcome: '', fu: undefined }; hydrate(S); drawLead(); refresh();
    toast(wasNew && touched(r.crm) ? 'Saved. Now in Outreach.' : 'Saved');
  },
  dnc: async () => { await patch(openId, { dnc: !crm(openId).dnc }); drawLead(); refresh(); },
  hide: async () => { await patch(openId, { hidden: !crm(openId).hidden }); refresh(); drawer.close(); },
};
const redrawLog = () => { const n = $('#lnote').value; $('#log').innerHTML = logForm(openId); $('#lnote').value = n; };
function setFilter(k, v) { filters[k] = v; shown = shownWait = 12; const side = $('.filters.side'); if (side) side.innerHTML = filterPanel(); list(); }

document.addEventListener('click', guard(async e => {
  const t = e.target.closest('[data-reach],[data-do],[data-seg],[data-work],[data-out],[data-fu],[data-saved],[data-unsave],[data-src],[data-rmsrc],[data-done],[data-pick],[data-radius],[data-arad],[data-report],[data-ask],[data-sync],[data-city],[data-syncsrc],[data-open]'); if (!t) return;
  const d = t.dataset;
  if (d.reach) { setTimeout(() => openLead(d.id, d.reach), 350); return; } // the phone or mail app opens; the log form is waiting on return
  if (d.do) return await DO[d.do]();
  if (d.seg) { if (d.seg === 'stage') setFilter('stage', d.v); else { if (d.seg === 'layout') layout = d.v; if (d.seg === 'outTab') outTab = d.v; if (d.seg === 'outView') outView = d.v; render(); } return; }
  if (d.work) { setFilter('work', filters.work.includes(d.work) ? filters.work.filter(x => x !== d.work) : [...filters.work, d.work]); $$(`[data-work="${d.work}"]`).forEach(x => x.setAttribute('aria-pressed', filters.work.includes(d.work))); return; }
  if (d.out) { draft.outcome = d.out; if (d.out === 'callback' && draft.fu === undefined) draft.fu = today(7); if (['won', 'notinterested'].includes(d.out) && draft.fu === undefined) draft.fu = ''; return redrawLog(); }
  if ('fu' in d) { draft.fu = d.fu; return redrawLog(); }
  if (d.saved) { filters = { ...F0, ...S.settings.saved[d.saved].filters }; if (modal.open) modal.close(); return render(); }
  if (d.unsave) { S.settings = await api('PUT', 'settings', { saved: S.settings.saved.filter((_, i) => i !== +d.unsave) }); if (modal.open) modal.close(); return render(); }
  if (d.src) { await api('PATCH', 'sources', { id: d.src, off: !!d.off }); await reload(); return render(); }
  if (d.rmsrc) { await api('DELETE', 'sources', { id: d.rmsrc }); await reload(); return render(); }
  if (d.done) { await patch(d.done, { followUp: null }); toast('Follow-up done'); return render(); }
  if (d.radius) { await api('PUT', 'settings', { radius: +d.radius }); await reload(); render(); return toast(`Radius is now ${d.radius} miles`); }
  if (d.arad) { area.radius = +d.arad; $$('[data-arad]').forEach(x => x.setAttribute('aria-pressed', x === t)); return drawArea(); }
  if ('sync' in d) { if (modal.open) modal.close(); return await startSync({ leadId: d.sync }); }
  if (d.syncsrc) return await startSync({ src: d.syncsrc });
  if (d.city) return await startSync({ city: d.city });
  if (d.ask) { if (modal.open) modal.close(); return askCity(d.ask); }
  if (d.report) return reportModal(d.report);
  if (d.pick) return pick(JSON.parse(d.pick));
  if (d.open) openLead(d.open);
}));
let pt, qt;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'ptext' && t.value.length > 40) { const id = openId; clearTimeout(pt); pt = setTimeout(guard(async () => { await api('POST', 'parse', { leadId: id, text: t.value }); await reload(); if (openId === id) drawLead(); refresh(); toast('Contact added'); }), 400); }
  if (t.id === 'q') { clearTimeout(qt); qt = setTimeout(() => { filters.q = t.value; shown = shownWait = 12; list(); }, 160); }
  if (t.id === 'place') { area.place = null; clearTimeout(pt); pt = setTimeout(guard(async () => { const q = t.value, r = await api('GET', `places?q=${encodeURIComponent(q)}`); if (!$('#place') || $('#place').value !== q) return; $('#opts').innerHTML = r.map(p => `<button type="button" data-pick="${esc(JSON.stringify(p))}">${esc(p.name)}</button>`).join(''); $('#opts').hidden = !r.length; }), 180); }
});
document.addEventListener('change', guard(async e => {
  const t = e.target, d = t.dataset;
  if (d.f) setFilter(d.f, ['min', 'days'].includes(d.f) ? +t.value : t.value);
  if (t.id === 'pdf') { const fs = [...t.files]; await addReports(fs.map(f => [f.name, () => sendPdf(f)])); if (t.isConnected) t.value = ''; }
  if (t.id === 'sort') setFilter('sort', t.value);
  if (t.id === 'fudate') { draft.fu = t.value; redrawLog(); }
  if (t.id === 'status') { await patch(openId, { status: t.value }); refresh(); }
  if (d.move) { await patch(d.move, { status: t.value }); render(); }
  if (d.s) { S.settings = await api('PUT', 'settings', { [d.s]: t.value }); hydrate(S); toast('Saved'); }
  if (t.id === 'notif') { const ok = t.checked && await Notification.requestPermission() === 'granted'; if (t.checked && !ok) toast('Alerts are blocked in your browser settings'); t.checked = ok; store.set('notify', ok); }
}));
document.addEventListener('submit', guard(async e => {
  if (e.target.id === 'login') { e.preventDefault(); await api('POST', 'login', { password: e.target.password.value }); modal.close(); await start(); }
  if (e.target.id === 'replink') { e.preventDefault(); const url = e.target.url.value; e.target.reset(); await addReports([['that link', () => api('POST', 'report-link', { url })]]); }
  if (e.target.id === 'addsrc') { e.preventDefault(); const b = $('button', e.target); b.disabled = true; b.textContent = 'Checking'; try { await api('POST', 'sources', { url: e.target.url.value }); await reload(); render(); toast('Added. Press Scan now to read it.'); } finally { b.disabled = false; b.textContent = 'Add office'; } }
}));
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'place') { e.preventDefault(); $('#opts button')?.click(); } });
for (const d of [drawer, modal]) d.addEventListener('click', e => { if (e.target === d && !$('#login')) d.close(); });
modal.addEventListener('cancel', e => { if ($('#login')) e.preventDefault(); });
drawer.addEventListener('close', () => { openId = null; if (history.state?.d) history.back(); });
addEventListener('popstate', () => { if (drawer.open && !history.state?.d) drawer.close(); });
addEventListener('hashchange', () => { if (S) { render(); scrollTo(0, 0); } });

async function start() {
  await reload();
  const has = k => S.all.some(l => l.stage === k);
  if (filters.stage === 'upcoming' && !has('upcoming') && has('awarded')) filters.stage = 'awarded'; // some cities only publish issued permits
  render(); watch();
}
start().catch(e => { if (!modal.open) main.innerHTML = `<div class="empty"><h2>Could not load Sparrow</h2><p>${esc(e.message)}</p></div>`; });
if (!preview && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
