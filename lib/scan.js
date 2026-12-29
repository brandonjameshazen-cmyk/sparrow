import { DAY, scoreLead, workTags, propertyOf, stageOf } from '../public/core.js';
import { builtins, discover, near, scanSource, recheck, enrich } from './sources.js';
import { toDate } from './normalize.js';

export const EVERY = DAY; // one automatic scan a day

export function makeScanner(db, settings = () => db.get('settings')) {
  const st = { running: false, step: '', done: 0, total: 0, found: 0 };
  const area = () => { const s = settings(); return s?.place ? { ...s.place, radius: s.radius } : null; };

  async function enrichLead(id) {
    const l = db.lead(id); if (!l || l.detail !== 'pending') return l;
    const src = db.sources().find(s => s.id === l.source);
    if (src?.detailBlocked) return manual(id);
    let d;
    try { d = await enrich(l, src); } catch (e) {
      // The site has a "humans only" check on permit pages. Respect it, and ask the person to open the page instead.
      if (e.blocked) { db.putSource({ ...src, detailBlocked: true }); db.tx(() => { for (const x of db.leads('2000')) if (x.source === src.id && x.detail === 'pending') manual(x.id); }); }
      throw e;
    }
    return apply(id, d);
  }
  const bare = id => { const { firstSeen, moved, ...lead } = db.lead(id); return lead; };
  function manual(id) { db.saveLead({ ...bare(id), detail: 'manual' }); return db.lead(id); }
  function apply(id, d) {
    const lead = bare(id);
    if (d) {
      if (d.status) lead.status = d.status;
      if (d.contacts.length) lead.contacts = d.contacts;
      lead.value ??= d.value; lead.desc = d.desc || lead.desc; lead.issued ??= toDate(d.issued);
      lead.tags = workTags(lead); lead.property = propertyOf(lead); lead.stage = stageOf(lead);
    }
    lead.detail = 'done'; db.saveLead(lead);
    return db.lead(id);
  }

  async function run() {
    const a = area();
    if (!a) throw new Error('Set your location first');
    if (st.running) return;
    Object.assign(st, { running: true, step: 'Looking for permit offices near you', done: 0, total: 0, found: 0 });
    const t0 = Date.now(), notes = []; let added = 0, moved = 0, ok = 0;
    try {
      const known = new Map(db.sources().map(s => [s.id, s]));
      for (const b of builtins()) if (near(b, a)) { const was = known.get(b.id) || {}, s = { ...was, ...b }; db.putSource(s); known.set(b.id, s); } // keep built-in details current
      const spot = `${a.lat},${a.lng},${a.radius}`, seen = db.get('discovered');
      if (seen?.spot !== spot || t0 - seen.at > 7 * DAY) {
        const before = notes.length;
        for (const s of await discover(a, m => notes.push(m))) if (!known.has(s.id) && ![...known.values()].some(k => s.dataset && k.dataset === s.dataset)) { db.putSource(s); known.set(s.id, s); }
        if (notes.length === before) db.set('discovered', { spot, at: t0 });
      }
      const list = [...known.values()].filter(s => !s.off && s.kind !== 'report' && near(s, a)); // reports are added by hand
      st.total = list.length;
      for (const s of list) {
        st.step = `Reading ${s.name}`;
        // First visit looks back 60 days (21 on slower Accela sites); after that, only what changed since.
        // Accela can only be searched by filing date, so once a day it re-reads the full window to catch permits that got issued.
        const full = s.spot !== spot || !s.lastOk || (s.kind === 'accela' && t0 - (s.fullAt || 0) > DAY);
        const since = full ? t0 - (s.kind === 'accela' ? 21 : 60) * DAY : s.lastOk - (s.kind === 'accela' ? 2 : 5) * DAY;
        if (full) s.read = [];
        try {
          const leads = await scanSource(s, since, a); let n = 0;
          db.tx(() => { for (const l of leads) { if (s.detailBlocked && l.detail) l.detail = 'manual'; const r = db.saveLead(l); if (r === 'new') { n++; added++; } if (r === 'moved') moved++; } });
          if (full && s.kind === 'accela') {
            st.step = `Checking which older ${s.name.replace(/, [A-Z]{2}$/, '')} permits were approved`;
            try { const older = await recheck(s); db.tx(() => { for (const l of older) { if (s.detailBlocked && l.detail) l.detail = 'manual'; if (db.saveLead(l, Date.now(), true) === 'moved') moved++; } }); } catch (e) { notes.push(`${s.name}: older permits were not checked. ${e.message}`); }
          }
          if (full) s.fullAt = t0;
          Object.assign(s, { lastOk: t0, lastAt: Date.now(), spot, count: leads.length, added: n, error: null }); ok++;
        } catch (e) { Object.assign(s, { lastAt: Date.now(), error: String(e.message).slice(0, 200) }); }
        const now = db.sources().find(x => x.id === s.id); // may have been switched off or removed mid-scan
        if (now) db.putSource({ ...s, off: now.off });
        st.done++; st.found = added;
      }
      const svc = settings().service;
      const todo = db.leads(new Date(t0 - 45 * DAY).toISOString().slice(0, 10)).filter(l => l.detail === 'pending' && l.stage !== 'closed')
        .map(l => [scoreLead(l, svc).score, l.id]).sort((x, y) => y[0] - x[0]).slice(0, 40);
      let i = 0, misses = 0;
      for (const [, id] of todo) {
        st.step = `Getting contact details, ${++i} of ${todo.length}`;
        try { await enrichLead(id); misses = 0; } catch (e) { if (e.blocked || ++misses > 3) break; }
      }
      db.prune(new Date(t0 - 240 * DAY).toISOString().slice(0, 10));
    } catch (e) { notes.push(e.message); }
    finally {
      if (added && !db.get('lastScan')?.added && !db.get('seenAt')) db.set('seenAt', Date.now()); // the first scan is the starting point, not news
      db.set('lastScan', { at: Date.now(), took: Date.now() - t0, added, moved, ok, tried: st.total, notes, spot: `${a.lat},${a.lng},${a.radius}` });
      Object.assign(st, { running: false, step: '' });
    }
  }
  // Checked every minute rather than on one long timer, so a restart never loses the schedule.
  function tick() {
    if (area() && !st.running && Date.now() - (db.get('lastScan')?.at || 0) >= EVERY) run();
  }
  return { status: st, run, tick, enrichLead, apply };
}
