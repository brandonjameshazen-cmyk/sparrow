// City permit reports published as PDFs. Each city prints fixed columns, so cells are read by position.
import { getDocumentProxy } from 'unpdf';
import { finish, toDate, toNumber, phone } from './normalize.js';
import { byZip, locate } from './places.js';
import { gridRows, reportMonth, rowsToLeads } from './sync.js';

const tidy = s => s.replace(/\s+/g, ' ').trim();

/** PDF -> lines of [x, text] cells, top to bottom. Pieces of text on nearly the same height share a line. */
export async function pdfLines(bytes) {
  if (Buffer.from(bytes.subarray(0, 1024)).indexOf('%PDF') < 0) throw new Error('That file is not a PDF');
  let doc; try { doc = await getDocumentProxy(new Uint8Array(bytes)); } catch { throw new Error('That PDF could not be opened'); }
  if (doc.numPages > 400) throw new Error('That PDF is too long to be a permit report');
  const out = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const { items } = await (await doc.getPage(p)).getTextContent(), rows = [];
      for (const i of items.filter(i => i.str?.trim()).sort((a, b) => b.transform[5] - a.transform[5])) {
        const y = i.transform[5], row = rows.at(-1);
        if (row && row.y - y <= 2) row.c.push([i.transform[4], i.str]); else rows.push({ y, c: [[i.transform[4], i.str]] });
      }
      for (const r of rows) out.push(Object.assign(r.c.sort((a, b) => a[0] - b[0]), { page: p, y: r.y }));
    }
  } finally { await doc.loadingTask?.destroy?.(); }
  return out;
}
const span = (line, from, to = 1e4) => tidy(line.filter(([x]) => x >= from && x < to).map(c => c[1]).join(' '));
const add = (o, k, v) => { if (v) o[k] = o[k] ? `${o[k]} ${v}` : v; };

// Some of the city's PDFs glue a label to its value ("Address: 12 Main St"). Split them back into columns.
const LABEL = [[/^(Permit #)\s+(.+)/, 61], [/^(Address:)\s+(.+)/, 61], [/^(Owner \(Private\):)\s+(.+)/, 94], [/^(Contractor:)\s+(.+)/, 78], [/^(Project Description:)\s+(.+)/, 124]];
function unglue(l) {
  for (const [re, x] of LABEL) { const m = l[0][1].match(re); if (m) return [[l[0][0], m[1]], [x, m[2]], ...l.slice(1)]; }
  return l;
}
function meridian(lines) {
  const out = []; let kind = '', cur = null, field = '';
  for (const l of lines.map(unglue)) {
    const t = tidy(l.map(c => c[1]).join(' ')), first = l[0][1].trim();
    if (/^(COMMERCIAL|RESIDENTIAL)$/.test(first) && l.length > 1) { cur = null; const k = span(l, 100); if (!/^TOTAL/.test(k)) kind = `${first[0]}${first.slice(1).toLowerCase()} ${{ New: 'new construction', ReSide: 'siding repair', ReRoof: 'reroof', Additions: 'addition' }[k] || k}`; continue; }
    if (/TOTAL VAL|^TOTAL\b|^\d+ PERMITS?$/.test(t)) { cur = null; continue; }
    if (/^Permit #/.test(first)) { out.push(cur = { type: kind, no: span(l, 55, 220), issued: span(l, 265, 370), value: span(l, 424) }); field = ''; continue; }
    // A permit can run over a page break, where the page heading is printed again.
    if (!cur || /BUILDING PERMITS FOR THE (MONTH|WEEK)|PAGE # ?\d|^\(\d+\)$|^[A-Z]{3} \d{4}$/.test(t) || (l[0][0] > 200 && /^C ?ITY OF/.test(t))) continue;
    if (/^Address:/.test(first)) { field = ''; cur.address = span(l, 55, 345); cur.sqft = Math.max(+span(l, 395, 450) || 0, +span(l, 504) || 0); }
    else if (/^Subdivision:/.test(first)) field = 'sub';
    else if (/^Owner/.test(first)) { field = 'owner'; cur.owner = span(l, 92, 305); cur.ownerPhone = span(l, 343); }
    else if (/^Contractor:/.test(first)) { field = 'company'; cur.company = span(l, 70, 236); cur.phone = span(l, 495); }
    else if (/^Project Description/.test(first)) { field = 'desc'; cur.desc = span(l, 118); }
    else if (field === 'desc') add(cur, 'desc', span(l, 118));
    else if (field === 'company') add(cur, 'company', span(l, 70, 236));
    else if (field === 'owner') add(cur, 'owner', span(l, 92, 305));
  }
  return out.map(r => {
    const self = /^PROPERTY OWNER/i.test(r.company || ''), none = /^NO CONTRACTOR/i.test(r.company || ''), tbd = /^TO BE DETERMINED|^TBD$/i.test(r.company || '');
    const contacts = [];
    if (r.company && !none && !(tbd && !phone(r.phone))) contacts.push({ role: self ? 'owner' : 'contractor', name: self ? r.owner || 'Property owner' : null, company: self || tbd ? null : r.company, phone: phone(r.phone), email: null });
    if (r.owner && !self) contacts.push({ role: 'owner', name: null, company: r.owner, phone: phone(r.ownerPhone), email: null });
    return { ...r, contacts };
  }).filter(r => !/walkthru|flood cert/i.test(r.type)); // paperwork, not jobs
}

const ROLE = /applicant|owner|contractor|architect|engineer|tenant|foreman|designer|contact|agent|manager|developer|builder/i;
function nampa(lines) {
  const out = []; let kind = '', use = '', cur = null, value = '', field = '';
  for (const l of lines) {
    const t = tidy(l.map(c => c[1]).join(' ')), first = l[0][1].trim();
    if (/^Project Type:/.test(first)) { kind = t.replace(/^Project Type:\s*/, ''); cur = null; continue; }
    if (/^(Structure Use|Occupancy By Group):/.test(first)) { use = t.replace(/^[^:]*:\s*|<undefined>/g, ''); cur = null; continue; }
    if (/^Tax Account:/.test(first)) { cur = null; value = t.match(/\$[\d,.]+$/)?.[0]; continue; }
    if (/^Permit Number:/.test(first)) { out.push(cur = { no: span(l, 98, 236), address: span(l, 305), value, type: tidy(`${kind} ${use}`), people: [] }); field = ''; continue; }
    if (!cur || /^Permit\(s\)|Valuation (Sub)?Total|Page \d+ of \d+|^\d+\/\d+\/\d{4} to \d/.test(t)) continue;
    if (/^Issue Date:/.test(first)) { cur.issued = span(l, 98, 236); cur.project = span(l, 305); field = 'project'; }
    else if (/^Scope of Work:/.test(first)) { cur.scope = span(l, 98); field = 'scope'; }
    else if (l[0][0] < 40 && ROLE.test(span(l, 0, 240))) { cur.people.push([span(l, 0, 240), span(l, 240, 410), span(l, 410)]); field = 'people'; }
    else if (field === 'scope' && l[0][0] > 90) add(cur, 'scope', span(l, 98));
    else if (field === 'project' && l[0][0] > 290) add(cur, 'project', span(l, 305));
  }
  return out.map(r => {
    const contacts = [];
    for (const [who, name, company] of r.people) {
      const role = /contractor|builder|foreman/i.test(who) ? 'contractor' : /applicant/i.test(who) ? 'applicant' : /architect|engineer|designer/i.test(who) ? 'architect' : 'owner';
      if ((name || company) && !contacts.some(c => c.name === (name || null) && c.company === (company || null))) contacts.push({ role, name: name || null, company: company || null, phone: null, email: null });
    }
    const same = (a, b) => a && b && b.toLowerCase().startsWith(a.toLowerCase().slice(0, 40));
    return { ...r, desc: same(r.project, r.scope) ? r.scope : [r.project, r.scope].filter(Boolean).join('. '), contacts };
  }).filter(r => !/^seeking occupancy/i.test(r.scope || ''));
}

export const REPORTS = {
  meridian: { test: /CITY OF MERIDIAN.*BUILDING PERMITS/, read: meridian, city: 'Meridian' },
  nampa: { test: /CITY OF NAMPA.*Permit Activity/i, read: nampa, city: 'Nampa' },
};

/** Any supported report -> { key, city, leads, from, to }. `hint` says where the file came from: { city, name }. */
export async function readReport(bytes, sources, hint = {}) {
  const lines = await pdfLines(bytes);
  const head = lines.slice(0, 12).map(l => tidy(l.map(c => c[1]).join(' '))).join(' ').replace(/C ITY/g, 'CITY').replace(/M ERIDIAN/g, 'MERIDIAN');
  const key = Object.keys(REPORTS).find(k => REPORTS[k].test.test(head));
  if (!key) return readGrid(lines, sources, hint, `${head} ${lines.slice(-3).flat().map(c => c[1]).join(' ')}`);
  const src = sources.find(s => s.report === key), leads = [];
  for (const r of REPORTS[key].read(lines)) {
    const issued = toDate(r.issued); if (!r.no || !issued || !r.desc) continue;
    const zip = key === 'nampa' ? r.address?.match(/\b\d{5}$/)?.[0] || null : null, z = byZip.get(zip), value = toNumber(r.value);
    leads.push(finish({
      no: r.no, type: r.type, desc: r.desc, status: 'Issued', use: null, applied: null, issued, value: value >= 500 ? value : null, sqft: r.sqft || null,
      address: r.address?.replace(/\s+\w+,\s*Id\s+\d{5}$/i, '') || null, city: src.city, zip, contacts: r.contacts, approx: true,
      ...locate(r.address, z ? { ...src, lat: z[3], lng: z[4] } : src), link: null,
    }, src));
  }
  if (!leads.length) throw new Error(`No permits were found in this ${REPORTS[key].city} report`);
  const days = leads.map(l => l.issued).sort();
  return { key, src, city: src.city, leads, from: days[0], to: days.at(-1) };
}

// Other cities print a plain table with their own column names.
function readGrid(lines, sources, hint, words) {
  const rows = gridRows(lines);
  if (!rows.length) throw new Error(lines.length ? 'No list of permits was found in this PDF' : 'This PDF is a scanned picture, so its words cannot be read');
  const known = sources.filter(s => s.kind === 'report'), all = `${hint.name || ''} ${words}`.toLowerCase();
  const src = known.find(s => s.city === hint.city) || known.find(s => all.includes(s.city.toLowerCase()));
  if (!src) throw Object.assign(new Error('Which city is this report from?'), { choose: known.map(s => s.city) });
  const leads = [...rowsToLeads(rows, src, reportMonth(hint.name) || reportMonth(words)).values()].map(l => ({ ...l, approx: true, ...locate(l.address, src) }));
  if (!leads.length) throw new Error(`No building permits could be read from this ${src.city} report`);
  const days = leads.map(l => l.issued || l.applied).sort();
  return { key: src.report, src, city: src.city, leads, from: days[0], to: days.at(-1) };
}
