import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS leads(id TEXT PRIMARY KEY, source TEXT, data TEXT NOT NULL, stage TEXT, day TEXT, first_seen INTEGER, updated INTEGER, moved INTEGER);
    CREATE INDEX IF NOT EXISTS leads_day ON leads(day);
    CREATE TABLE IF NOT EXISTS crm(lead_id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activities(id INTEGER PRIMARY KEY, lead_id TEXT, ts INTEGER, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
  const p = s => db.prepare(s), J = JSON.parse, S = JSON.stringify;
  const q = {
    lead: p('SELECT * FROM leads WHERE id=?'), putLead: p('INSERT INTO leads VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,stage=excluded.stage,day=excluded.day,updated=excluded.updated,moved=excluded.moved'),
    leads: p('SELECT * FROM leads WHERE day>=? OR id IN (SELECT lead_id FROM crm) ORDER BY day DESC LIMIT 30000'),
    crmOne: p('SELECT data FROM crm WHERE lead_id=?'), crm: p('SELECT * FROM crm'), putCrm: p('INSERT INTO crm VALUES(?,?) ON CONFLICT(lead_id) DO UPDATE SET data=excluded.data'),
    act: p('INSERT INTO activities(lead_id,ts,data) VALUES(?,?,?)'), acts: p('SELECT * FROM activities ORDER BY ts DESC'), delAct: p('DELETE FROM activities WHERE id=?'),
    srcs: p('SELECT data FROM sources'), putSrc: p('INSERT INTO sources VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data'), delSrc: p('DELETE FROM sources WHERE id=?'),
    kv: p('SELECT v FROM kv WHERE k=?'), putKv: p('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v'),
    prune: p('DELETE FROM leads WHERE day<? AND id NOT IN (SELECT lead_id FROM crm)'),
  };
  const row = r => r && { ...J(r.data), firstSeen: r.first_seen, moved: r.moved };
  return {
    tx(fn) { db.exec('BEGIN'); try { const v = fn(); db.exec('COMMIT'); return v; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    lead: id => row(q.lead.get(id)),
    leads: since => q.leads.all(since).map(row),
    /** Returns 'new', 'moved' (upcoming -> awarded) or 'same'. Details fetched earlier are never wiped by a thinner rescan. */
    saveLead(l, now = Date.now(), quiet = false) {
      const old = q.lead.get(l.id), was = old && J(old.data);
      if (was) {
        // What was read from the permit's own page beats a report that only names the company.
        if (!l.contacts.length || (was.detail === 'done' && l.detail !== 'done')) {
          // Unless the report names who applied and what was saved before does not.
          const id = c => String(c.name || c.company || '').toLowerCase(), who = was.contacts.some(c => c.role === 'applicant') ? [] : l.contacts.filter(c => c.role === 'applicant');
          l.contacts = [...who.map(a => ({ ...a, phone: a.phone || was.contacts.find(c => id(c) === id(a))?.phone || null })), ...was.contacts.filter(c => !who.some(a => id(a) === id(c)))];
        }
        if (!l.detail && /^(manual|done)$/.test(was.detail || '') && was.link) { l.link = was.link; if (was.detail === 'manual') l.detail = 'manual'; }
        for (const k of ['value', 'sqft', 'issued', 'applied', 'address', 'approvedSeen', 'approvedAfter']) if (was[k] != null) l[k] ??= was[k];
        // An older report read late must not turn an approved permit back into a waiting one.
        if (was.stage === 'awarded' && l.stage === 'upcoming') { l.stage = 'awarded'; l.status = was.status; if (was.contacts.length) l.contacts = was.contacts; }
        if (was.detail === 'done') { l.detail = 'done'; l.desc = was.desc; l.tags = was.tags; l.property = was.property; }
      }
      const moved = old && old.stage === 'upcoming' && l.stage === 'awarded';
      // Some offices show that a permit was approved but not when. Then the day it was noticed counts, with the last day it was still waiting.
      if (moved && !l.issued) { l.approvedSeen = new Date(now).toISOString().slice(0, 10); l.approvedAfter = new Date(old.updated).toISOString().slice(0, 10); }
      q.putLead.run(l.id, l.source, S(l), l.stage, l.issued || l.approvedSeen || l.applied, old?.first_seen ?? (quiet ? 1 : now), now, moved ? now : old?.moved ?? null);
      return !old ? 'new' : moved ? 'moved' : 'same';
    },
    crm: () => Object.fromEntries(q.crm.all().map(r => [r.lead_id, J(r.data)])),
    crmOne: id => { const r = q.crmOne.get(id); return r ? J(r.data) : null; },
    putCrm: (id, d) => q.putCrm.run(id, S(d)),
    addActivity: a => Number(q.act.run(a.leadId, a.ts, S(a)).lastInsertRowid),
    activities: () => q.acts.all().map(r => ({ ...J(r.data), id: r.id })),
    sources: () => q.srcs.all().map(r => J(r.data)),
    putSource: s => q.putSrc.run(s.id, S(s)), delSource: id => q.delSrc.run(id),
    get: (k, d = null) => { const r = q.kv.get(k); return r ? J(r.v) : d; }, set: (k, v) => q.putKv.run(k, S(v)),
    prune: day => q.prune.run(day), close: () => db.close(),
  };
}
