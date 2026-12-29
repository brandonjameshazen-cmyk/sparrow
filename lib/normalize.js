// Every city names its columns differently. This maps any permit row onto one shape.
import { workTags, propertyOf, stageOf } from '../public/core.js';
import { byZip, findCity } from './places.js';

const FIELDS = {
  no: [/^permit_?(no|num|number|nbr|id)?_?$/, /^(permit|record|case|application|folder|job|project)_?(no|num|number|nbr|id|filing_number)$/, /permit.*(num|no$|nbr)/, /^record_?id$/, /^job__$/, /^id$/],
  type: [/^permit_?type_?(desc|description|definition|name|mapped)$/, /^permit_?type$/, /^(record|work|job|application|folder|case)_?(type|class|classification)(_?(desc|description|name))?$/, /permit.*(type|class)/, /^type$/, /^work_?class$/],
  desc: [/^(work|job|project|permit|proposed)_?(work_?)?(desc|description|descriptio)$/, /^description(_?of_?work)?$/, /^(scope|scope_?of_?work|work_?performed|comments)$/, /desc/, /^project_?name$/],
  status: [/^(permit_?|current_?|record_?|application_?|case_?|filing_?)?status(_?(current|desc|description|mapped))?$/, /^latest_?status$/, /status$/],
  applied: [/^(applied|application|submitted|submittal|filed|filing|received|intake|opened?|applic|created?|entry|file)_?(start_?)?(date|dt|on)$/, /^date_?(applied|filed|submitted|received|opened|entered)$/, /^(permit_?)?(appl|submit|filed|receiv).*(date|dt)/, /^applieddate$/],
  issued: [/^(issue|issued|issuance|permit_?issue|permit_?issued|first_?permit)_?(date|dt|on)$/, /^date_?issued$/, /issu.*(date|dt)|(date|dt).*issu/],
  value: [/^(total_?)?(job|project|construction|const|estimated|est|declared|reported|building|permit|work|improvement|initial)_?(project_?|job_?|construction_?)?(value|valuation|cost|costs)(_?(total|amount))?$/, /^(valuation|value|cost)$/, /valuation/, /(job|project|construct|reported).*(value|cost)/],
  address: [/^(full_?|site_?|project_?|street_?|property_?|permit_?|original_?|primary_?|work_?|location_?|job_?)?address(_?(full|1|line_?1|number_?and_?street))?$/, /^(site|job|project)_?location$/, /^originaladdress1$/, /^location$/, /^address/],
  city: [/^(original_?|site_?|project_?|property_?|job_?)?city$/, /^(municipality|jurisdiction)$/],
  zip: [/^(original_?|site_?|project_?|property_?|job_?)?(zip|zip_?code|postal_?code|postcode)$/, /^zip/],
  lat: [/^(gis_?)?lat(itude)?$/], lng: [/^(gis_?)?(lng|lon|long|longitude)$/],
  sqft: [/^total_?new_?add_?sq_?ft$/, /^(total_?)?(new_?)?(sq_?ft|square_?feet|square_?footage|sqft)$/],
  use: [/^(proposed_?use|occupancy(_?type)?|use_?type|building_?use|landuse)$/],
  link: [/^(link|url|permit_?url|record_?url|detail_?url)$/],
};
const key = k => k.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_');
const has = v => v !== null && v !== undefined && String(v).trim() !== '';

/** Work out which column is which. */
export function mapColumns(cols) {
  const list = cols.map(c => [key(c), c]), out = {};
  for (const [f, tests] of Object.entries(FIELDS))
    for (const t of tests) { const hit = list.find(([k]) => t.test(k)); if (hit) { out[f] = hit[1]; break; } }
  return out;
}
export const looksLikePermits = m => !!((m.issued || m.applied) && (m.no || m.address) && (m.type || m.desc));

export function toDate(v) {
  if (!has(v)) return null;
  let t = typeof v === 'number' || /^\d{12,13}$/.test(v) ? +v : Date.parse(String(v).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'));
  if (!Number.isFinite(t) || t < Date.UTC(1990, 0) || t > Date.now() + 400 * 86400000) return null;
  return new Date(t).toISOString().slice(0, 10);
}
export const toNumber = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
export function phone(v) {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10})/, '').slice(0, 10);
  return /^[2-9]\d{9}$/.test(d) && !/^(\d)\1+$/.test(d) ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : null;
}
export const email = v => String(v ?? '').match(/[\w.+'-]+@[\w-]+(\.[\w-]+)+/)?.[0].toLowerCase() || null;
const clean = v => has(v) && typeof v !== 'object' ? String(v).replace(/\s+/g, ' ').trim().slice(0, 1500) : null;

const ROLES = [['contractor', /contractor|licensed_prof|builder/], ['applicant', /applicant|permittee|filing_rep/], ['owner', /owner/], ['architect', /architect|engineer|designer/]];
export function contactsFrom(row) {
  const groups = {};
  const put = (id, role, k, v) => {
    const g = groups[id] ||= { role, f: {} };
    if (/phone|tel(ephone)?_?(no|num)?$|mobile|cell/.test(k)) g.f.phone ||= phone(v);
    else if (/e?mail/.test(k) && email(v)) g.f.email ||= email(v);
    else if (/address|city|state|zip|licen[sc]e|type|date|fax|_id$|status|_no$|num|street|country|title|trade/.test(k)) return;
    else if (/first/.test(k)) g.f.first ||= clean(v);
    else if (/last/.test(k)) g.f.last ||= clean(v);
    else if (/middle|initial/.test(k)) return;
    else if (/company|business|firm|organi|dba/.test(k)) g.f.company ||= clean(v);
    else if (/name|full/.test(k) || /^(contractor|applicant|owner|architect|builder|permittee)s?$/.test(k)) g.f.name ||= clean(v);
  };
  for (const [c, v] of Object.entries(row)) {
    if (!has(v) || typeof v === 'object') continue;
    const k = key(c), num = k.match(/^contact_(\d+)_(.+)/);
    if (num) {
      const kind = String(row[`contact_${num[1]}_type`] || '').toLowerCase();
      put('c' + num[1], /owner/.test(kind) ? 'owner' : /architect|engineer/.test(kind) ? 'architect' : /applicant|expedit/.test(kind) ? 'applicant' : 'contractor', num[2], v);
      continue;
    }
    const r = ROLES.find(([, re]) => re.test(k));
    if (r) put(r[0], r[0], k, v);
    else if (/^(contact|phone|email)/.test(k)) put('contact', 'applicant', k, v);
  }
  return Object.values(groups).map(({ role, f }) => ({
    role, name: f.name || [f.first, f.last].filter(Boolean).join(' ') || null, company: f.company || null, phone: f.phone || null, email: f.email || null,
  })).filter(c => c.name || c.company || c.phone || c.email).slice(0, 6);
}

function point(row, m) {
  let lat = m.lat && +row[m.lat], lng = m.lng && +row[m.lng];
  if (!lat || !lng) for (const v of Object.values(row)) {
    if (!v || typeof v !== 'object') continue;
    if (Array.isArray(v.coordinates) && typeof v.coordinates[0] === 'number') { [lng, lat] = v.coordinates; break; }
    if (v.latitude && v.longitude) { lat = +v.latitude; lng = +v.longitude; break; }
  }
  return lat > 15 && lat < 72 && lng < -60 && lng > -180 ? [lat, lng] : null;
}

/** One raw row -> one lead, or null when it isn't usable. */
export function normalize(row, m, src) {
  const g = f => m[f] ? clean(row[m[f]]) : null;
  let address = g('address');
  if (/^point|^\(?-?\d+\.\d+/i.test(address || '')) address = clean(Object.entries(row).find(([k, v]) => /address/.test(key(k)) && /^\d+\s+\w/.test(v || ''))?.[1]);
  if (!address || /^\d+$/.test(address)) {
    const part = re => { const k = Object.keys(row).find(c => re.test(key(c)) && has(row[c])); return k ? clean(row[k]) : null; };
    address = [part(/^(street_?number|house_?(no|number|_)|address_?number|st_?no)/), part(/^(street_?direction|predir|street_?prefix)/), part(/^(street_?name|st_?name)$/), part(/^(street_?suffix|street_?type)$/)].filter(Boolean).join(' ') || address;
  }
  const zip = (g('zip') || address?.match(/\b(\d{5})(-\d{4})?\s*$/)?.[1] || '').slice(0, 5) || null;
  const lead = {
    no: g('no'), type: g('type'), desc: g('desc'), status: g('status'), use: g('use'),
    applied: m.applied ? toDate(row[m.applied]) : null, issued: m.issued ? toDate(row[m.issued]) : null,
    value: m.value ? toNumber(row[m.value]) : null, sqft: m.sqft ? toNumber(row[m.sqft]) : null,
    address, city: g('city') || (zip && byZip.get(zip)?.[1]) || src.city || null, zip, contacts: contactsFrom(row),
  };
  // Some cities split the value by trade and leave the total blank.
  if (!lead.value) lead.value = Math.max(0, ...Object.keys(row).filter(k => /valuation|initial_cost|job_value/.test(key(k))).map(k => toNumber(row[k]) || 0)) || null;
  if (lead.value < 500) lead.value = null; // $0 and $1 are placeholders
  const now = new Date().toISOString().slice(0, 10);
  if (lead.issued > now) lead.issued = null;
  if (lead.applied > now) lead.applied = null;
  if (!lead.applied && !lead.issued) return null;
  if (!lead.type && !lead.desc) return null;
  let p = point(row, m);
  if (!p) {
    const z = byZip.get(zip), c = !z && lead.city && src.state && findCity(lead.city, src.state);
    p = z ? [z[3], z[4]] : c ? [c.lat, c.lng] : src.lat ? [src.lat, src.lng] : null;
    lead.approx = true;
  }
  if (!p) return null;
  [lead.lat, lead.lng] = p.map(x => +x.toFixed(5));
  const link = m.link && (typeof row[m.link] === 'object' ? row[m.link]?.url : row[m.link]);
  lead.link = /^https:\/\//.test(link || '') ? link : src.home;
  return finish(lead, src);
}

const nice = s => s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s/-])([a-z])/g, m => m.toUpperCase()).replace(/\b(Nw|Ne|Sw|Se|Ih|Us|Fm|Rm)\b/g, m => m.toUpperCase()) : s;
export function finish(lead, src) {
  lead.address = nice(lead.address); lead.city = nice(lead.city);
  lead.source = src.id; lead.sourceName = src.name;
  lead.id = `${src.id}|${lead.no || [lead.address, lead.applied || lead.issued, lead.type].join('~').toLowerCase()}`.slice(0, 200);
  lead.stage = stageOf(lead); lead.tags = workTags(lead); lead.property = propertyOf(lead);
  return lead;
}
