// The scanners. Three systems cover most US permit offices that publish online:
//   Socrata and ArcGIS (open-data APIs) and Accela Citizen Access (a search website).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { miles, DAY } from '../public/core.js';
import { citiesNear, nearestPlace, byZip } from './places.js';
import { get, getJson } from './net.js';
import { mapColumns, looksLikePermits, normalize, finish, toDate, toNumber, phone, email } from './normalize.js';
import { scanFeed } from './feeds.js';
import { accelaScan, accelaDetail } from './accela.js';

const isoDay = t => new Date(t).toISOString().slice(0, 10);
const sid = s => createHash('sha1').update(s).digest('hex').slice(0, 10);
const withId = s => ({ ...s, id: s.id || sid(s.kind + (s.host || '') + (s.dataset || '') + (s.layer || '') + (s.base || '') + (s.module || '') + (s.report || '') + (s.feed || '')) });

export const builtins = () => JSON.parse(readFileSync(new URL('../data/portals.json', import.meta.url))).map(withId);

// ---------- Socrata ----------
const socrataUrl = (s, q) => `https://${s.host}/resource/${s.dataset}.json?${new URLSearchParams(q)}`;
async function socrataColumns(s) {
  const meta = await getJson(`https://${s.host}/api/views/${s.dataset}.json`);
  return (meta.columns || []).filter(c => !c.fieldName.startsWith(':')).map(c => ({ name: c.fieldName, type: c.dataTypeName }));
}
async function scanSocrata(s, since) {
  const cols = await socrataColumns(s), map = mapColumns(cols.map(c => c.name));
  if (!looksLikePermits(map)) throw new Error('This dataset does not look like permits');
  const home = `https://${s.host}/d/${s.dataset}`, out = new Map();
  for (const f of ['applied', 'issued']) {
    const col = map[f]; if (!col) continue;
    const typed = /date/.test(cols.find(c => c.name === col)?.type || '');
    // Dates stored as text can't be range-filtered safely, so take the newest-added rows and filter here.
    const q = typed ? { $where: `${col} >= '${isoDay(since)}T00:00:00'`, $order: `${col} DESC`, $limit: 4000 } : { $order: ':id DESC', $limit: 4000 };
    for (const row of await getJson(socrataUrl(s, q))) {
      const l = normalize(row, map, { ...s, home });
      if (l && Date.parse(l.issued || l.applied) >= since - DAY) out.set(l.id, l);
    }
  }
  return [...out.values()];
}

// ---------- ArcGIS ----------
async function scanArcgis(s, since, area) {
  if (s.window) since = Math.min(since, Date.now() - s.window * DAY); // lists that are posted weeks after the filing date
  const meta = await getJson(`${s.layer}?f=json`);
  if (meta.error) throw new Error(meta.error.message || 'Layer is not public');
  const fields = meta.fields || [], map = s.map || mapColumns(fields.map(f => f.name));
  if (!looksLikePermits(map)) throw new Error('This layer does not look like permits');
  const dates = ['applied', 'issued'].map(f => map[f]).filter(Boolean);
  const typed = dates.filter(d => fields.find(f => f.name === d)?.type === 'esriFieldTypeDate');
  const q = {
    f: 'json', outFields: '*', outSR: 4326, returnGeometry: !!meta.geometryType, resultRecordCount: Math.min(meta.maxRecordCount || 1000, 2000),
    where: typed.length ? typed.map(d => `${d} >= DATE '${isoDay(since)}'`).join(' OR ') : '1=1',
    ...(typed.length ? { orderByFields: `${typed.at(-1)} DESC` } : meta.objectIdField ? { orderByFields: `${meta.objectIdField} DESC` } : {}),
    ...(meta.geometryType && area ? { geometry: `${area.lng},${area.lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, distance: area.radius, units: 'esriSRUnit_StatuteMile', spatialRel: 'esriSpatialRelIntersects' } : {}),
  };
  const out = new Map();
  for (let offset = 0; offset < 6000;) {
    const page = await getJson(`${s.layer}/query?${new URLSearchParams({ ...q, resultOffset: offset })}`);
    if (page.error) throw new Error(page.error.message || 'Query refused');
    for (const { attributes: a, geometry: g } of page.features || []) {
      const pt = g?.x ? [g.x, g.y] : (g?.rings?.[0] && middle(g.rings[0])) || g?.paths?.[0]?.[0] || g?.points?.[0];
      const l = normalize(pt ? { ...a, _pt: { coordinates: pt } } : a, pt ? { ...map, lat: null, lng: null } : map, { ...s, home: s.home || s.layer });
      if (l && s.plans) planLead(l, a, s); else if (l && s.map) countyLead(l, a, s);
      if (l && Date.parse(l.issued || l.applied) >= since - DAY) out.set(l.id, l);
    }
    offset += page.features?.length || 0;
    if (!page.exceededTransferLimit || !page.features?.length) break;
  }
  return [...out.values()];
}

const middle = r => [0, 1].map(i => (Math.min(...r.map(p => p[i])) + Math.max(...r.map(p => p[i]))) / 2);

// A new neighborhood or business park that a developer has asked a city to approve. Comes months before the building permits.
function planLead(l, a, s) {
  const homes = a.resunits_total || 0, lots = a.commerciallots || 0, name = (l.desc || 'Unnamed').trim();
  l.city = String(a.agency || '').replace(/^City of /i, '').trim(); l.address = `${name} development`;
  l.desc = `${name}: ${[homes && `${homes.toLocaleString('en-US')} new homes`, lots && `${lots} commercial lots`].filter(Boolean).join(' and ') || 'new development'} planned`;
  l.use = a.landusetype || null; l.type = `New development, ${l.type || 'plan'}`; l.contacts = []; l.planned = true;
  finish(l, s); l.tags = ['newbuild', 'excavation'];
}

// A county permit list writes "12 Main St, Nampa 836510000" in one field, and "Active" means open, not issued.
function countyLead(l, a, s) {
  const m = l.address?.match(/^(.*?),\s*([A-Za-z ]+?)(?:\s+(\d{5})?\d*)?$/); if (m) { l.address = m[1].trim(); l.city = m[2].trim(); l.zip = m[3] || null; }
  if (/^0 /.test(l.address || '')) l.address = l.address.slice(2);
  l.type = (l.type || '').replace(/^\d+ /, ''); l.desc = (l.desc || '').split('|')[0].replace(/\*\*.*?\*\*|\*[^*]*\*|DO NOT ISSUE.*$|\(orig .*?\)/g, '').replace(/\b(new )?SFR\b/i, (_, n) => `${n || 'New '}single-family home`).trim() || l.type;
  if (s.quiet?.includes(l.status)) l.status = l.issued ? 'Issued' : 'In review';
  const who = String(a[s.map.contractor] || '').replace(/\s+/g, ' ').trim();
  l.contacts = who && !/^owner$/i.test(who) ? [{ role: 'contractor', name: null, company: who, phone: null, email: null }] : [];
  finish(l, s);
}

// ---------- Finding portals near a place ----------
const NAME = /permit/i, NOT = /regional building permits|parking|\btrees?\b|elevator|liquor|alcohol|food|event|burn|vendor|well\b|septic|taxi|film|animal|air quality|right.of.way|encroach|storm ?water|wetland|sign permits|\btest\b|deprecated|archive/i;

export async function discover(area, log = () => {}) {
  const found = [];
  const { lat, lng, radius } = area, cities = citiesNear(lat, lng, radius);
  const names = [...new Set(cities.map(c => c.city.toLowerCase().replace(/[^a-z]/g, '')))].filter(n => n.length >= 5);
  const states = new Set(cities.map(c => c.state));
  const stateNames = [...states].map(s => STATE[s]).filter(Boolean);

  await getJson(`https://api.us.socrata.com/api/catalog/v1?${new URLSearchParams({ q: 'building permits', only: 'datasets', limit: 400 })}`).then(cat => {
    for (const r of cat.results || []) {
      const n = r.resource?.name || '', host = r.metadata?.domain || '';
      const who = `${host} ${r.resource?.attribution || ''}`.toLowerCase();
      if (!NAME.test(n) || NOT.test(n) || !host) continue;
      const m = mapColumns(r.resource.columns_field_name || []);
      if (!looksLikePermits(m) || Date.now() - Date.parse(r.resource.data_updated_at || 0) > 60 * DAY) continue;
      const flat = who.replace(/[^a-z]/g, ''), city = cities.find(c => names.includes(c.city.toLowerCase().replace(/[^a-z]/g, '')) && flat.includes(c.city.toLowerCase().replace(/[^a-z]/g, '')));
      // A city name alone can match the wrong state; without mapped coordinates we need the state named too.
      const located = m.lat || (r.resource.columns_datatype || []).some(t => /Point|Location/i.test(t));
      if (!city || !(located || stateNames.some(s => who.includes(s)) || [...states].some(s => new RegExp(`\\b${s}\\b|${s.toLowerCase()}\\.gov`).test(host + ' ' + (r.resource.attribution || ''))))) continue;
      found.push({ kind: 'socrata', name: `${city.name}: ${n}`, host, dataset: r.resource.id, lat: city.lat, lng: city.lng, state: city.state, city: city.city });
    }
  }).catch(e => log(`Socrata directory: ${e.message}`));

  const d = Math.min(radius, 50) / 69, dx = d / Math.cos(lat * Math.PI / 180);
  const q = '(title:"building permits" OR title:"building permit" OR title:"permits issued" OR title:"issued permits" OR title:"construction permits" OR title:"active permits") AND type:"Feature Service"';
  await getJson(`https://www.arcgis.com/sharing/rest/search?${new URLSearchParams({ q, bbox: [lng - dx, lat - d, lng + dx, lat + d].map(n => n.toFixed(3)).join(), f: 'json', num: 50, sortField: 'modified', sortOrder: 'desc' })}`).then(async res => {
    let tried = 0;
    for (const it of res.results || []) {
      if (!it.url || NOT.test(it.title) || tried >= 12) continue;
      const [[w, s], [e, n]] = it.extent?.length ? it.extent : [[-180, -90], [180, 90]];
      if (e - w > 8 || n - s > 8 || w > lng + dx || e < lng - dx || s > lat + d || n < lat - d) continue; // statewide-or-smaller, and near here
      tried++;
      try {
        const base = it.url.replace(/^http:/, 'https:').replace(/\/+$/, ''), isLayer = /\/\d+$/.test(base);
        const svc = isLayer ? null : await getJson(`${base}?f=json`);
        for (const l of (isLayer ? [{ url: base }] : [...(svc.layers || []), ...(svc.tables || [])].slice(0, 3).map(x => ({ url: `${base}/${x.id}` })))) {
          const meta = await getJson(`${l.url}?f=json`);
          if (!looksLikePermits(mapColumns((meta.fields || []).map(f => f.name)))) continue;
          const here = nearestPlace((s + n) / 2, (w + e) / 2);
          found.push({ kind: 'arcgis', name: `${it.title.replace(/_/g, ' ')}${here ? ` (${here.name})` : ''}`, layer: l.url, home: `https://www.arcgis.com/home/item.html?id=${it.id}`, lat: here?.lat ?? lat, lng: here?.lng ?? lng, state: here?.name.slice(-2), city: null });
        }
      } catch { /* one private or broken layer should not stop the search */ }
    }
  }).catch(e => log(`ArcGIS directory: ${e.message}`));
  return [...new Map(found.map(s => [s.dataset || s.layer, withId(s)])).values()];
}

/** Turn a pasted web address into a source, checking that it really holds permits. */
export async function sourceFromUrl(raw, place) {
  let u; try { u = new URL(raw.trim()); } catch { throw new Error('Paste the full web address, starting with https://'); }
  const at = { lat: place?.lat, lng: place?.lng, state: place?.name?.match(/, ([A-Z]{2})/)?.[1], city: place?.name?.split(',')[0] };
  const ds = u.pathname.match(/\b([a-z0-9]{4}-[a-z0-9]{4})\b/);
  if (/\/(FeatureServer|MapServer)(\/\d+)?\/?$/i.test(u.pathname)) {
    const layer = `https://${u.host}${u.pathname.replace(/\/$/, '')}`.replace(/(Server)$/i, '$1/0');
    const meta = await getJson(`${layer}?f=json`);
    if (!looksLikePermits(mapColumns((meta.fields || []).map(f => f.name)))) throw new Error('That map layer has no permit dates and numbers Sparrow can read');
    return withId({ kind: 'arcgis', name: meta.name || u.host, layer, ...at, custom: true });
  }
  const aca = raw.match(/^(https?:\/\/[^?#]+?)\/(?:Default|Welcome|Dashboard|Login|Cap\/\w+)\.aspx/i) || (/accela\.com|citizenaccess/i.test(raw) && [0, raw.split(/[?#]/)[0].replace(/\/+$/, '')]);
  if (aca) {
    const module = u.searchParams.get('module') || 'Building';
    await get(`${aca[1]}/Cap/CapHome.aspx?module=${encodeURIComponent(module)}&TabName=${encodeURIComponent(module)}`);
    return withId({ kind: 'accela', name: `${at.city || u.host} permits`, base: aca[1], module, ...at, custom: true });
  }
  if (ds) {
    const s = { kind: 'socrata', host: u.host, dataset: ds[1] };
    if (!looksLikePermits(mapColumns((await socrataColumns(s)).map(c => c.name)))) throw new Error('That dataset has no permit dates and numbers Sparrow can read');
    return withId({ ...s, name: `${u.host} permits`, ...at, custom: true });
  }
  throw new Error('Sparrow can read Accela, Socrata and ArcGIS permit pages. This address is none of those.');
}

/** Only permit offices inside the circle are ever contacted. */
export const near = (s, a) => miles(s.lat, s.lng, a.lat, a.lng) <= a.radius;

export async function scanSource(s, since, area) {
  const leads = s.kind === 'feed' ? await scanFeed(s, since) : s.kind === 'socrata' ? await scanSocrata(s, since) : s.kind === 'arcgis' ? await scanArcgis(s, since, area) : await accelaScan(s, since, { finish, toDate, byZip });
  return leads.filter(l => l.stage !== 'closed' || l.issued).map(l => ({ ...l, dist: miles(area.lat, area.lng, l.lat, l.lng) })).filter(l => l.dist <= area.radius);
}
export async function enrich(lead, s) {
  if (s?.kind !== 'accela' || !lead.link) return null;
  return accelaDetail(lead, s, { toNumber, phone, email });
}

const STATE = Object.fromEntries('AL alabama,AK alaska,AZ arizona,AR arkansas,CA california,CO colorado,CT connecticut,DE delaware,DC districtofcolumbia,FL florida,GA georgia,HI hawaii,ID idaho,IL illinois,IN indiana,IA iowa,KS kansas,KY kentucky,LA louisiana,ME maine,MD maryland,MA massachusetts,MI michigan,MN minnesota,MS mississippi,MO missouri,MT montana,NE nebraska,NV nevada,NH newhampshire,NJ newjersey,NM newmexico,NY newyork,NC northcarolina,ND northdakota,OH ohio,OK oklahoma,OR oregon,PA pennsylvania,RI rhodeisland,SC southcarolina,SD southdakota,TN tennessee,TX texas,UT utah,VT vermont,VA virginia,WA washington,WV westvirginia,WI wisconsin,WY wyoming'.split(',').map(x => x.split(' ')));

/** Older filings, a few filing days at a time, longest unchecked first: which ones have been approved since? */
const LOOK = 150, PER_SCAN = 30;
export async function recheck(s, now = Date.now()) {
  if (s.kind !== 'accela') return [];
  const seen = s.checked || {}, days = [];
  for (let n = 21; n <= LOOK; n++) { const d = isoDay(now - n * DAY); if (![0, 6].includes(new Date(d).getUTCDay())) days.push(d); }
  days.sort((a, b) => (seen[a] || 0) - (seen[b] || 0) || b.localeCompare(a)); const pick = days.slice(0, PER_SCAN);
  const leads = await accelaScan(s, 0, { finish, toDate, byZip }, pick.map(d => Date.parse(d)));
  s.checked = Object.fromEntries(days.map(d => [d, pick.includes(d) ? now : seen[d]]).filter(x => x[1]));
  return leads;
}
