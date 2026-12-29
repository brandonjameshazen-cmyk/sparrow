// Accela Citizen Access: the public permit search page many cities use. There is no open API, so
// this fills in the same date search a visitor would, reads the results, and opens permit pages
// slowly and in small numbers. It respects robots.txt and never signs in.
import { get } from './net.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'", apos: "'" };
export const decode = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => ENT[e] ?? (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))) : m));
export const strip = h => decode(h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/div|\/tr|\/td|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const attr = (tag, a) => { const m = tag.match(new RegExp(`\\s${a}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i')); return m ? decode(m[2] ?? m[3]) : null; };

export function formFields(html) {
  const f = {};
  for (const [t] of html.matchAll(/<input\b[^>]*>/gi)) {
    const n = attr(t, 'name'), type = (attr(t, 'type') || 'text').toLowerCase();
    if (!n || /submit|button|image|file|password/.test(type) || (/checkbox|radio/.test(type) && !/\schecked/i.test(t))) continue;
    f[n] = attr(t, 'value') || '';
  }
  for (const [, t, body] of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const n = attr(' ' + t, 'name'); if (!n) continue;
    const opts = [...body.matchAll(/<option\b[^>]*>/gi)].map(o => o[0]);
    f[n] = attr(opts.find(o => /\sselected/i.test(o)) || opts[0] || '', 'value') || '';
  }
  return f;
}

/** Read the results grid. Cells are recognised by Accela's label ids, not by column position. */
export function parseResults(html, base) {
  const rows = [];
  for (const [tr] of html.matchAll(/<tr\b[^>]*ACA_TabRow_(?:Odd|Even)[^>]*>[\s\S]*?(?=<tr\b[^>]*ACA_TabRow|<\/table>)/gi)) {
    const cell = re => { const m = tr.match(new RegExp(`<(span|a)\\b[^>]*id="[^"]*_(?:${re})"[^>]*>([\\s\\S]*?)</\\1>`, 'i')); return m ? strip(m[2]) || null : null; };
    const href = tr.match(/href="([^"]*CapDetail\.aspx[^"]*)"/i)?.[1];
    const no = cell('lblPermitNumber\\d*|lblAltId\\d*|hlPermitNumber\\d*');
    if (!no) continue;
    rows.push({
      no, link: href ? new URL(decode(href), `${base}/Cap/`).href : null,
      date: cell('lblUpdatedTime|lblCreatedDate|lblOpenedDate|lblDate\\d*|lblFileDate'),
      type: cell('lblType|lblPermitType|lblRecordType'), status: cell('lblStatus'),
      desc: cell('lblDescription|lblShortNotes|lblShortNote'), project: cell('lblProjectName|lblPermitAddress\\d+Name'),
      address: cell('lblPermitAddress|lblAddress|lblPermitAddress1'),
    });
  }
  const next = html.match(/__doPostBack\((?:'|&#39;)([^'&]*gdvPermitList[^'&]*)(?:'|&#39;)[^>]*>\s*(?:<[^>]+>\s*)*Next/i)?.[1];
  return { rows, next: next ? decode(next) : null };
}

const TRADE = /electric|mechanical|plumb|hvac|water heater|\bgas\b|sprinkler|alarm|low voltage|irrigation|backflow|sewer|right.of.way|\bsign\b|event|inspection only|trade/i;
// Some cities leave the type column out, but the permit number starts with it.
const PREFIX = { BLD: 'Building permit', RES: 'Residential permit', COM: 'Commercial permit', DEM: 'Demolition permit', ELE: 'Electrical permit', MEC: 'Mechanical permit', PLM: 'Plumbing permit', PLU: 'Plumbing permit', FIR: 'Fire alarm permit', PRK: 'Event permit', GRD: 'Grading permit' };
const typeOf = r => r.type || PREFIX[r.no.match(/^[A-Z]{3}/)?.[0]] || null;
export const isTrade = r => TRADE.test(r.type || '') && !/building|resid.*(new|remodel|add)|commercial/i.test(r.type || '');

const robots = new Map();
async function allowed(url) {
  const u = new URL(url);
  if (!robots.has(u.origin)) robots.set(u.origin, await get(`${u.origin}/robots.txt`, { tries: 1, timeout: 15000 }).then(r => r.text, () => ''));
  let on = false, last = '', hit = ['', true];
  for (const line of robots.get(u.origin).split('\n')) {
    const [, k, v] = line.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/) || [];
    if (!k) continue;
    const key = k.toLowerCase();
    if (key === 'user-agent') { on = (last === 'user-agent' && on) || v === '*' || /sparrow/i.test(v); }
    else if (on && v && (key === 'disallow' || key === 'allow') && u.pathname.toLowerCase().startsWith(v.replace(/\*.*$/, '').toLowerCase()) && v.length > hit[0].length) hit = [v, key === 'allow'];
    last = key;
  }
  return hit[1];
}

function session() {
  const jar = new Map();
  return {
    gap: 900, cookies: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    onCookies: list => list.forEach(c => { const [kv] = c.split(';'), i = kv.indexOf('='); jar.set(kv.slice(0, i).trim(), kv.slice(i + 1)); }),
    open(url, opt = {}) { return get(url, { gap: 900, cookies: this.cookies, onCookies: this.onCookies, ...opt, headers: { cookie: this.cookies(), ...opt.headers } }); },
  };
}

/** `since` reads every filing day from then until now. `days` reads only those filing days, to see what became of older permits. */
export async function accelaScan(s, since, { finish, toDate, byZip }, days = null) {
  const m = encodeURIComponent(s.module || 'Building'), url = `${s.base}/Cap/CapHome.aspx?module=${m}&TabName=${m}`;
  if (!await allowed(url)) throw new Error('This site asks automated tools not to search it');
  const web = session();
  let { text } = await web.open(url);
  const form = formFields(text), P = 'ctl00$PlaceHolderMain$', G = P + 'generalSearchForm$';
  if (!(G + 'txtGSStartDate' in form)) throw new Error('The permit search form was not found. The site may need a sign-in or a different module name.');
  const us = t => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', month: '2-digit', day: '2-digit', year: 'numeric' });
  const post = (html, target, extra = {}) => web.open(url, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', referer: url },
    body: new URLSearchParams({ ...formFields(html), ...extra, __EVENTTARGET: target, __EVENTARGUMENT: '' }).toString(),
  });
  const all = new Map();
  // Busy cities file 100+ permits a day and long result lists get cut off, so search one day at a time.
  const step = 86400000, list = days || [];
  if (!days) for (let t = Date.now(); t > since && list.length < 30; t -= step) list.push(t);
  for (const t of list) {
    const dates = { [G + 'txtGSStartDate']: us(t), [G + 'txtGSEndDate']: us(t) };
    let page = (await post(text, P + 'btnNewSearch', dates)).text;
    for (let i = 0; i < 25; i++) {
      const { rows, next } = parseResults(page, s.base);
      // A search with a single match goes straight to that permit's page.
      if (!rows.length && /PermitDetailList/.test(page)) break;
      rows.forEach(r => all.set(r.no, r));
      if (!next) break;
      page = (await post(page, next, dates)).text;
    }
  }
  return [...all.values()].map(r => ({ ...r, type: typeOf(r) })).filter(r => !isTrade(r)).map(r => {
    const zip = r.address?.match(/\b(\d{5})(?:-\d{4})?\b(?!.*\b\d{5}\b)/)?.[1], z = byZip.get(zip), applied = toDate(r.date);
    if (!applied || !(r.type || r.desc || r.project)) return null;
    return finish({
      no: r.no, type: r.type, desc: [r.project, r.desc].filter(Boolean).join('. ') || r.type, status: r.status, applied, issued: null,
      value: null, sqft: null, address: r.address?.split('\n')[0].replace(/,[^,]*\b[A-Z]{2},?\s+\d{5}(-\d{4})?\s*$/, '') || null, city: z?.[1] || s.city || null, zip: zip || null, contacts: [], approx: true,
      lat: z?.[3] ?? s.lat, lng: z?.[4] ?? s.lng, link: r.link || url, detail: r.link ? 'pending' : null,
    }, s);
  }).filter(Boolean);
}

/** People, value and scope from one permit page. */
export function parseDetail(html, { toNumber, phone, email }) {
  const text = strip(html), contacts = [];
  const LABELS = 'Applicant|Licensed Professional|Contractor|Owner|Property Owner|Contact|Architect|Engineer|Project Description|Job Value|More Details|Related Contacts|Application Information|Parcel Information|Fees|Inspections|Processing Status|Attachments|Work Location|Record Details|Additional Information';
  const section = re => text.match(new RegExp(`(?:^|\\n)(?:${re})(?: Information)?\\s*:?\\s*\\n([\\s\\S]{2,700}?)(?=\\n(?:${LABELS})[^\\n]{0,20}:?\\s*\\n|$)`, 'i'))?.[1];
  for (const [role, re] of [['contractor', 'Licensed Professionals?|Contractor'], ['applicant', 'Applicant'], ['owner', '(?:Property )?Owner']]) {
    const s = section(re); if (!s) continue;
    const lines = s.split('\n').map(x => x.trim()).filter(Boolean), c = { role, name: null, company: null, phone: null, email: email(s) };
    c.phone = phone(s.match(/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}/)?.[0]);
    const words = lines.filter(l => !/@|^\W*$|phone|e-?mail|fax|^\(?\d|,\s*[A-Z]{2}\b|\b\d{5}\b|licen[sc]e|p\.?o\.? box|united states|view additional/i.test(l));
    const co = words.find(l => /\b(llc|inc|corp|co|company|ltd|homes|construction|builders?|contract(ors?|ing)|services|group|roofing|design)\b\.?/i.test(l));
    c.company = co || null; c.name = words.find(l => l !== co && /[a-z]/i.test(l) && l.length < 80) || null;
    if (c.name || c.company || c.phone || c.email) contacts.push(c);
  }
  const value = text.match(/(?:Job Value|Valuation|Project Value|Construction (?:Value|Cost)|Estimated Cost)[^\d\n]{0,20}\n?\s*\$?\s*([\d,]+(?:\.\d+)?)/i)?.[1];
  return { contacts, value: toNumber(value), desc: section('Project Description|Description of Work|Work Description')?.replace(/\n/g, ' ').slice(0, 1500) || null, issued: text.match(/(?:Date Issued|Issued? Date|Issued On)\s*:?\s*\n?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1] || null };
}
export async function accelaDetail(lead, s, h) {
  if (new URL(lead.link).origin !== new URL(s.base).origin || !await allowed(lead.link)) return null;
  return parseDetail((await session().open(lead.link)).text, h);
}
