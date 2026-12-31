// Rules shared by the server and the browser: what a permit is, who to call first, and why.

export const DAY = 86400000;

export function miles(aLat, aLng, bLat, bLng) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Kinds of work, read from the permit's own words.
export const WORK = {
  demolition: ['Demolition', /\bdemo(lish|lition|s)?\b|tear[- ]?(down|out)|\braz(e|ing)\b|wreck/i],
  newbuild: ['New building', /new [^.;]{0,60}(dwelling|residence|\bhomes?\b|building)|new (construction|building|home|house|sfr|sfd|single|res|comm|dwelling|duplex|townho|apartment|multi|warehouse|shell)|\b(sfr|sfd)\b|erect|ground[- ]?up|construct (a |an )?(new|\d)/i],
  remodel: ['Remodel', /remodel|renovat|alter(ation|ing)?\b|rehab|interior (finish|work|build)|kitchen|bath(room)?\b|basement|tenant (improve|finish|build)|\bT\.?I\.?\b|build[- ]?out|repair|conversion|convert/i],
  addition: ['Addition', /\baddition\b(?!al)|\badu\b|accessory dwelling|expan(d|sion)|\bdeck\b|patio cover|porch|carport|garage (conver|addition)|(new|build|construct) (detached )?garage/i],
  concrete: ['Concrete', /concrete|foundation|footing|\bslab\b|retaining wall|paving|sidewalk|driveway|flatwork/i],
  excavation: ['Excavation & grading', /excavat|grading|earthwork|site ?work|trench|\bfill\b|land disturb/i],
  roofing: ['Roofing', /re-?roof|roofing|shingle|\broof\b(?!top)/i],
  electrical: ['Electrical', /electric|panel upgrade|wiring|\bev charg/i],
  plumbing: ['Plumbing', /plumb|water heater|sewer|re-?pipe|gas line|backflow/i],
  hvac: ['HVAC', /\bhvac\b|mechanical|furnace|air condition|heat pump|rooftop unit|\bA\/C\b|duct/i],
  pool: ['Pool & spa', /\bpool\b|\bspa\b|hot tub/i],
  solar: ['Solar', /solar|photovolt|\bpv\b/i],
  fence: ['Fence', /\bfenc(e|ing)\b/i],
  framing: ['Framing & drywall', /framing|drywall|sheetrock|partition/i],
  sign: ['Signs', /\bsign(age|s)?\b(?!ed)/i],
};

// What you sell -> the kinds of work that need it, best first.
export const SERVICES = {
  dumpster: ['Dumpster rental', { demolition: 30, newbuild: 27, remodel: 25, roofing: 25, addition: 22, concrete: 15, excavation: 14, pool: 12, framing: 14 }],
  general: ['General contracting', { newbuild: 30, remodel: 28, addition: 28, demolition: 18, concrete: 15 }],
  concrete: ['Concrete', { concrete: 30, newbuild: 27, addition: 22, pool: 20, excavation: 16 }],
  demolition: ['Demolition', { demolition: 30, remodel: 20, newbuild: 14, addition: 14 }],
  excavation: ['Excavation & grading', { excavation: 30, newbuild: 27, pool: 24, concrete: 20, addition: 14 }],
  roofing: ['Roofing', { roofing: 30, newbuild: 27, addition: 22, solar: 15 }],
  electrical: ['Electrical', { electrical: 28, newbuild: 28, remodel: 23, addition: 22, solar: 20, pool: 16 }],
  plumbing: ['Plumbing', { plumbing: 28, newbuild: 28, remodel: 24, addition: 20, pool: 18 }],
  hvac: ['HVAC', { hvac: 28, newbuild: 28, remodel: 20, addition: 20 }],
  drywall: ['Framing & drywall', { framing: 30, newbuild: 27, remodel: 25, addition: 25 }],
  landscaping: ['Landscaping & fencing', { fence: 26, newbuild: 26, pool: 26, excavation: 18, addition: 12 }],
  cleaning: ['Site cleaning', { newbuild: 28, remodel: 26, addition: 18, demolition: 15 }],
  materials: ['Materials & equipment', { newbuild: 28, concrete: 24, roofing: 22, demolition: 22, remodel: 22, addition: 22, excavation: 24 }],
  other: ['Something else', {}],
};

export function workTags(lead) {
  const text = `${lead.type || ''} . ${lead.desc || ''}`;
  return Object.keys(WORK).filter(k => WORK[k][1].test(text));
}

export function propertyOf(lead) {
  const t = `${lead.type || ''} ${lead.desc || ''} ${lead.use || ''}`;
  if (/commercial|office|retail|restaurant|warehouse|industrial|tenant|hotel|school|hospital|church|store\b|\bshell\b/i.test(t)) return 'commercial';
  if (/apartment|multi[- ]?family|condo|\bduplex|triplex|townho/i.test(t)) return 'multifamily';
  if (/resid|single[- ]?family|dwelling|\bhome\b|\bhouse\b|\bsfr?\b|\bsfd\b|kitchen|bath|\badu\b/i.test(t)) return 'residential';
  return '';
}

// "Awarded" is what permit offices call "issued". Upcoming = filed, still under review.
export function stageOf({ status = '', applied, issued }) {
  const s = String(status).toLowerCase();
  if (/expir|cancel|void|withdr|denied|reject|revok|abandon|finaled|signed.?off|\bfinal\b|\bclosed\b|certificate of occ|\bc of o\b|\bcofo\b/.test(s)) return 'closed';
  if (/not issued|ready (to|for) issu|pending|in review|under review|submitted|applied|received|incomplete|corrections|awaiting|approved to issue/.test(s)) return 'upcoming';
  if (/complete/.test(s) && !/review|applica|plan|intake/.test(s)) return 'closed';
  if (issued) return 'awarded';
  if (/issued|active|inspection|under construction|permitted/.test(s)) return 'awarded';
  return 'upcoming';
}

export const daysSince = (iso, now = Date.now()) => iso ? Math.floor((now - Date.parse(iso)) / DAY) : null;

/** The day a permit was approved (permit offices say "issued"), or null when it is not approved or the office does not say. */
/** Days between the last look that said waiting and the first that said approved. */
export const approvalGap = l => l.issued || !l.approvedSeen ? 0 : Math.round((Date.parse(l.approvedSeen) - Date.parse(l.approvedAfter || l.approvedSeen)) / DAY);
export const approvedOn = l => l.stage !== 'awarded' ? null : l.issued || (approvalGap(l) > 7 ? l.approvedAfter : l.approvedSeen) || (l.moved ? new Date(l.moved).toISOString().slice(0, 10) : null);
/** Approved first, freshest approvals on top, best jobs first within each. Then everything still waiting. */
export function byApproval(a, b, now = Date.now()) {
  const g = l => { if (l.stage !== 'awarded') return 9; const d = daysSince(approvedOn(l) || l.applied, now); return d == null ? 5 : d <= 7 ? 0 : d <= 14 ? 1 : d <= 30 ? 2 : d <= 60 ? 3 : 6; };
  return g(a) - g(b) || b.score - a.score;
}

// Where the job is in its buying window.
export function timing(lead, now = Date.now()) {
  if (lead.stage === 'closed') return { key: 'late', label: 'Finished', pts: 0 };
  if (lead.stage === 'awarded') {
    const d = daysSince(approvedOn(lead) || lead.applied, now) ?? 99;
    if (d <= 14) return { key: 'start', label: 'Starting now', pts: 40 };
    if (d <= 45) return { key: 'start', label: 'Just underway', pts: 28 };
    return { key: 'late', label: 'Well underway', pts: 10 };
  }
  if (lead.planned) return { key: 'plan', label: 'Early plans', pts: 16 }; // months away from needing anyone on site
  const d = daysSince(lead.applied, now) ?? 45;
  if (d <= 10) return { key: 'hot', label: 'Just filed', pts: 36 };
  if (d <= 45) return { key: 'hot', label: 'Choosing help', pts: 40 };
  if (d <= 120) return { key: 'start', label: 'Permit due soon', pts: 28 };
  return { key: 'late', label: 'Slow mover', pts: 12 };
}

/** One job often has several permits (building, electrical, plumbing) or sits in two datasets. Show it once. */
export function groupJobs(leads, crm = {}) {
  const flat = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''), byNo = new Map(), byJob = new Map(), out = [];
  const rank = l => (crm[l.id] ? 1e3 : 0) + (/building|new|demo|remodel|construct/i.test(l.type || '') ? 4 : 0) + (l.value ? 2 : 0) + (contactsOf(l).some(c => c.phone) ? 1 : 0);
  for (const l of [...leads].sort((a, b) => rank(b) - rank(a))) {
    const place = flat(l.address), no = l.no && flat(l.no).length > 5 && `${flat(l.no)}|${place}`, job = place && l.desc && `${place}|${flat(l.desc).slice(0, 60)}`;
    const top = (no && byNo.get(no)) || (job && byJob.get(job));
    if (top && !crm[l.id]) {
      for (const c of contactsOf(l)) if (top.contacts.length < 8 && !top.contacts.some(x => flat(x.name || x.company) === flat(c.name || c.company) || (c.phone && x.phone === c.phone))) top.contacts.push(c);
      if (l.stage === 'awarded' && top.stage === 'upcoming') Object.assign(top, { stage: 'awarded', status: l.status, issued: l.issued, approvedSeen: l.approvedSeen, approvedAfter: l.approvedAfter, moved: l.moved || top.moved });
      top.value ??= l.value; if (l.no !== top.no) (top.related ||= []).push([l.no, l.type].filter(Boolean).join(', '));
      continue;
    }
    const keep = { ...l, contacts: [...(l.contacts || [])] }; out.push(keep);
    if (no) byNo.set(no, keep); if (job) byJob.set(job, keep);
  }
  return out;
}

// The same company is spelled differently from city to city, so names are boiled down before they are compared.
const ALIAS = { cbh: 'corey barton homes', 'cbh homes': 'corey barton homes' };
export const companyKey = s => {
  const k = String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(llc|inc|co|corp|company|ltd|the|and)\b/g, '').replace(/\b(bros|brother)\b/g, 'brothers').replace(/\bconst(r|ru|ruc|ruct|ructi|ructio)?\b/g, 'construction').replace(/\s+/g, ' ').trim().replace(/( of)? (idaho|id)$/, '');
  return ALIAS[k] || k;
};
/** Every name a company goes by: "Smith LLC DBA Smith Homes" is two. */
export const companyKeys = s => [...new Set([s, ...String(s || '').split(/\bd\.?\/?b\.?\/?a\b\.?/i)].map(companyKey))].filter(k => k.length > 5 && !/^(to be determined|property owner|home ?owner|owner builder|unknown)/.test(k));
/** Adds the phones on these leads to a phone book: { company key: { phone: times seen } }. */
export function learnPhones(leads, book = {}) {
  for (const l of leads) for (const c of l.contacts) if (c.phone && !c.borrowed && !c.looked) for (const k of companyKeys(c.company)) { const m = book[k] ??= {}; m[c.phone] = (m[c.phone] || 0) + 1; }
  return book;
}

/** The same company often lists a phone on one permit and not on another. Carry it over, and say so. */
export function fillPhones(leads, saved = {}) {
  const book = learnPhones(leads, structuredClone(saved)), full = new Map(), names = Object.keys(book);
  for (const l of leads) for (const c of l.contacts) if (c.phone) for (const k of companyKeys(c.company)) full.set(k, c.company);
  // Printed reports cut long names short ("TH CONSTRUCTIO"), so a long enough start may match one full name.
  const cut = new Map(), find = k => { if (Object.hasOwn(book, k)) return k; if (k.length < 12) return; if (!cut.has(k)) { const h = names.filter(b => b.startsWith(k)); cut.set(k, h.length === 1 ? h[0] : undefined); } return cut.get(k); };
  for (const l of leads) for (const c of l.contacts) {
    if (c.phone || !c.company) continue; const own = companyKeys(c.company), k = own.map(find).find(Boolean); if (!k) continue;
    c.phone = Object.entries(book[k]).sort((a, b) => b[1] - a[1])[0][0]; c.borrowed = true; const whole = full.get(k); if (whole && (!own.includes(k) || whole.toLowerCase().startsWith(c.company.toLowerCase()))) c.company = whole;
  }
  return leads;
}

export const contactsOf = lead => (lead.contacts || []).filter((c, i, all) => (c.name || c.company || c.phone || c.email)
  && !all.slice(0, i).some(x => x.phone === c.phone && (x.email || null) === (c.email || null) && (x.name || '').toLowerCase() === (c.name || '').toLowerCase()));
const HUMAN = /^\p{L}[\p{L}.'’-]*(?:,? [\p{L}.'’-]+){1,4}$/iu, FIRM = /\b(llc|inc|corp|co|company|ltd|homes?|construction|builders?|contract(ors?|ing)|services?|group|roofing|excavation|concrete|steel|mechanical|heating|cooling|hvac|air|water|signs?|solar|industries|trucking|structures|constructio|constructi?|dirtworks|unlimited|dba|design|electric(al)?|plumbing|properties|development|church|city|county|trust|partners|architects?|owner|determined)\b/i;
export const isPerson = c => !!c.name && HUMAN.test(c.name.trim()) && !FIRM.test(c.name);
/** The person who applied. Once the permit's own page has been read, any person it names other than the owner will do. */
export function applicantOf(l) {
  const all = contactsOf(l); return all.find(c => c.role === 'added' && c.name) || all.find(c => c.role === 'applicant' && isPerson(c)) || all.find(c => c.role === 'contractor' && c.company && isPerson(c)) || (l.detail === 'done' && all.find(c => c.role !== 'owner' && isPerson(c))) || null; // a person named beside the contractor handles the permit
}
/** Remembers who applied for each company: { company key: { name, phone, email } }. */
export function learnPeople(contacts, book = {}, firm = null) {
  for (const c of contacts) if (c.role === 'applicant' && isPerson(c)) for (const k of companyKeys(c.company || firm)) book[k] = { name: c.name, phone: c.phone || null, email: c.email || null };
  return book;
}
/** The same person usually applies for all of a company's permits, so permits not read yet show that name, marked as borrowed. */
export function fillPeople(leads, book = {}) {
  for (const l of leads) if (l.detail !== 'done' && !applicantOf(l)) for (const c of l.contacts) {
    const k = companyKeys(c.company).find(k => Object.hasOwn(book, k)); if (!k) continue; l.contacts = [{ role: 'applicant', company: c.company, ...book[k], borrowed: true }, ...l.contacts]; break;
  }
  return leads;
}
export function bestContact(lead) {
  const rank = { added: 0, applicant: 1, contractor: 2, owner: 3, architect: 4 };
  return contactsOf(lead).map((c, i) => [(c.phone ? 0 : 10) + (c.email ? 0 : 5) + (rank[c.role] ?? 5) + i / 10, c])
    .sort((a, b) => a[0] - b[0])[0]?.[1] || null;
}

export function scoreLead(lead, service = 'other', now = Date.now()) {
  const t = timing(lead, now), why = [];
  const fits = SERVICES[service]?.[1] || {};
  const best = lead.tags.map(k => [fits[k] || 0, k]).sort((a, b) => b[0] - a[0])[0];
  const fit = service === 'other' || !SERVICES[service] ? 15 : best?.[0] || 3;
  const v = lead.value || 0;
  const val = v >= 1e6 ? 15 : v >= 250000 ? 12 : v >= 50000 ? 8 : v >= 10000 ? 5 : 2;
  const c = contactsOf(lead);
  const reach = c.some(x => x.phone) ? 15 : c.some(x => x.email) ? 12 : c.length ? 6 : 0;
  why.push(lead.stage === 'awarded'
    ? approvedOn(lead) ? `${t.label}: approved ${ago(approvedOn(lead), now)}` : `${t.label}: approved`
    : `${t.label}: filed ${ago(lead.applied, now)}, not approved yet`);
  if (service !== 'other' && best?.[0] >= 14) why.push(`${WORK[best[1]][0]} work usually needs ${SERVICES[service][0].toLowerCase()}`);
  if (v >= 50000) why.push(`${money(v)} listed job value`);
  why.push(reach === 15 ? 'Phone number on file' : reach === 12 ? 'Email on file' : reach ? 'Name on file, no phone listed' : 'No contact listed yet');
  return { score: Math.min(100, t.pts + fit + val + reach), timing: t, why };
}

export function money(n) {
  if (!n) return '';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 1000) return `$${Math.round(n / 1000)}K`;
  return `$${Math.round(n)}`;
}
export function ago(iso, now = Date.now()) {
  const d = daysSince(iso, now);
  if (d == null || Number.isNaN(d)) return 'date not listed';
  return d < 0 ? `in ${-d}d` : d === 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}

// A readable headline: the permit's own description, tidied.
export function titleOf(lead) {
  let s = String(lead.desc || lead.type || 'Permit').replace(/\s+/g, ' ').trim();
  if (s.length > 12 && s === s.toUpperCase()) s = s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, m => m.toUpperCase());
  return s.length > 130 ? s.slice(0, 127).replace(/\s+\S*$/, '') + '…' : s;
}

export const OUTCOMES = {
  noanswer: ['No answer', false], voicemail: ['Left voicemail', false], emailed: ['Email sent', false],
  callback: ['Call me back later', true], interested: ['Interested', true], quoted: ['Sent a quote', true],
  won: ['Won the job', true], notinterested: ['Not interested', true], wrong: ['Wrong number', false], note: ['Note', null],
};
export const PIPELINE = { new: 'Not contacted', contacted: 'Contacted', interested: 'Interested', quoted: 'Quoted', won: 'Won', lost: 'Not a fit' };
export const OUTCOME_STATUS = { noanswer: 'contacted', voicemail: 'contacted', emailed: 'contacted', callback: 'contacted', wrong: 'contacted', interested: 'interested', quoted: 'quoted', won: 'won', notinterested: 'lost' };

// Apply one logged call/email/note to a lead's outreach record.
export function applyActivity(crm = {}, a) {
  const next = { status: 'new', ...crm };
  const to = OUTCOME_STATUS[a.outcome];
  const order = ['new', 'contacted', 'interested', 'quoted'];
  // A missed call must not knock an interested lead back down.
  if (to && !(to === 'contacted' && order.indexOf(next.status) !== 0)) next.status = to;
  if (OUTCOMES[a.outcome]?.[1] === true) next.answered = true;
  if (to) next.lastContact = a.ts;
  if ('followUp' in a) next.followUp = a.followUp || null;
  return next;
}
