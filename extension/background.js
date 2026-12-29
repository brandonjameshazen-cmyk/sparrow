// Opens the government page you clicked in Sparrow, and passes what that page shows back to your own Sparrow.
importScripts('config.js');
const S = chrome.storage.session, key = id => 'tab' + id;

async function call(path, body, type = 'application/json') {
  let r;
  try { r = await fetch(`${SPARROW}/api/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body }); }
  catch { return { error: 'Could not reach Sparrow' }; }
  const j = await r.json().catch(() => ({ error: 'Sparrow did not answer' }));
  return r.ok ? j : { error: r.status === 401 ? 'Sign in to Sparrow first' : j.error };
}
const tell = async m => { for (const t of await chrome.tabs.query({ url: SPARROW + '/*' })) chrome.tabs.sendMessage(t.id, m).catch(() => {}); };
const mark = (tabId, text, title, color = '#13704a') => { chrome.action.setBadgeText({ tabId, text }).catch(() => {}); chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {}); chrome.action.setTitle({ tabId, title }).catch(() => {}); };
// What a tab was opened for. Tabs opened from it (a report, a permit in a new tab) belong to the same job.
async function jobOf(tab) {
  const v = await S.get([key(tab.id), key(tab.openerTabId)]), job = v[key(tab.id)] || (tab.openerTabId && v[key(tab.openerTabId)]) || null;
  if (job && !v[key(tab.id)]) await S.set({ [key(tab.id)]: job });
  return job;
}
// One tab is used for every permit, so a hundred syncs do not leave a hundred tabs.
async function open(m, from) {
  const { work } = await S.get('work'), old = work && await chrome.tabs.get(work).catch(() => null), job = { leadId: m.leadId, city: m.city, no: m.no, address: m.address, exact: m.exact, batch: m.batch };
  if (old && old.windowId === from.windowId) {
    await S.set({ [key(old.id)]: job }); mark(old.id, '', 'Sparrow Sync');
    if (old.url?.split('#')[0] === m.url.split('#')[0]) { await chrome.tabs.update(old.id, { url: m.url, active: true }); return chrome.tabs.reload(old.id); }
    return chrome.tabs.update(old.id, { url: m.url, active: true });
  }
  const t = await chrome.tabs.create({ url: 'about:blank', active: true, index: from.index + 1, windowId: from.windowId });
  await S.set({ work: t.id, [key(t.id)]: job }); await chrome.tabs.update(t.id, { url: m.url });
}
// The permits of one city, worked through in the same tab: one press by you opens one permit.
async function next(tab, start) {
  const { queue } = await S.get('queue'), job = await jobOf(tab); if (!queue) return { end: true };
  if (job?.leadId) queue.seen.push(job.leadId); await S.set({ queue });
  const r = await call('sync/next', { ids: queue.ids, skip: queue.seen, start }); if (r.down) await tell(r); if (!r.url) return r;
  await S.set({ [key(tab.id)]: { leadId: r.leadId, no: r.no, address: r.address, exact: r.exact, batch: r.batch } }); mark(tab.id, '', 'Sparrow Sync'); await tell({ opened: r.leadId });
  await chrome.tabs.update(tab.id, { url: r.url }); return r;
}
async function result(tab, r) {
  if (r.error) mark(tab.id, '!', r.error, '#b3261e');
  else if (r.saved) mark(tab.id, r.reach ? '✓' : '–', r.reach ? 'Saved to Sparrow' : 'Saved, but this page shows no phone or email', r.reach ? '#13704a' : '#4f6679');
  else if (r.list) mark(tab.id, `+${r.list.added}`, `${r.list.city}: ${r.list.count} permits read, ${r.list.added} new`);
  if (r.error || r.saved || r.list || r.linked) await tell(r);
}
async function sendPdf(tab, job) {
  const url = tab.url, done = key(tab.id) + 'pdf'; if ((await S.get(done))[done] === url) return; await S.set({ [done]: url });
  let r;
  try {
    const f = await fetch(url, { credentials: 'include', cache: 'force-cache' }), b = await f.arrayBuffer(); if (!f.ok || !new TextDecoder().decode(b.slice(0, 1024)).includes('%PDF')) throw 0;
    const x = await call(`report?url=${encodeURIComponent(url)}&name=${encodeURIComponent(decodeURIComponent(url.split(/[?#]/)[0].split('/').pop()))}&host=${encodeURIComponent(new URL(url).host)}${job?.city ? `&city=${encodeURIComponent(job.city)}` : ''}`, b, 'application/pdf');
    r = x.error ? x : { list: x };
  } catch { r = { error: 'That PDF would not open here. Save it, then add it in Sparrow.' }; }
  await result(tab, r);
}
const isPdf = async tab => (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.contentType }).then(r => r[0]?.result, () => null) || (/\.pdf($|[?#])/i.test(tab.url) ? 'application/pdf' : '')) === 'application/pdf';

chrome.runtime.onMessage.addListener((m, { tab }, reply) => {
  (async () => {
    if (m.do === 'open') { if (!tab.url.startsWith(SPARROW + '/') || !/^https:\/\//.test(m.url)) return {}; await S.set({ queue: { ids: m.ids || [], seen: [] } }); await open(m, tab); return {}; }
    if (m.do === 'next') return next(tab);
    if (m.do === 'reports') { const r = await call('sync/reports', { page: tab.url, city: (await jobOf(tab))?.city, files: m.files, load: m.load }); if (r.list) await result(tab, r); return r; }
    // A report the person asked for on a city page, read there and passed on.
    if (m.do === 'pdf') { const b = Uint8Array.from(atob(m.data), c => c.charCodeAt(0)), x = await call(`report?name=${encodeURIComponent(m.name)}&url=${encodeURIComponent(m.url)}&city=${encodeURIComponent(m.city)}`, b, 'application/pdf'), r = x.error ? x : { list: x }; await result(tab, r); return r; }
    if (m.do === 'job') return { job: await jobOf(tab) };
    if (m.do === 'capture') { const job = await jobOf(tab), { queue } = await S.get('queue'), r = await call('sync/capture', { ...m.page, leadId: job?.leadId, city: job?.city, ...(queue?.ids.length && !job?.city && { ids: queue.ids, skip: queue.seen }) }); await result(tab, r); return r; }
    return {};
  })().then(reply, () => reply({}));
  return true;
});
// A report you open from a city page in the same job is sent too. PDFs opened any other way are left alone.
chrome.tabs.onUpdated.addListener(async (id, change, tab) => { if (change.status !== 'complete' || !/^https:/.test(tab.url || '')) return; const job = await jobOf(tab); if (job?.city && await isPdf(tab)) sendPdf(tab, job); });
// The toolbar button sends whatever page or PDF is open.
chrome.action.onClicked.addListener(async tab => {
  if (!/^https?:/.test(tab.url || '') || tab.url.startsWith(SPARROW)) return chrome.tabs.create({ url: SPARROW });
  if (await isPdf(tab)) { await S.remove(key(tab.id) + 'pdf'); return sendPdf(tab, await jobOf(tab)); }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { globalThis.sparrowAsked = true; } });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] });
});
chrome.tabs.onRemoved.addListener(async id => { await S.remove([key(id), key(id) + 'pdf']); if ((await S.get('work')).work === id) await S.remove('work'); });
chrome.runtime.onInstalled.addListener(async () => { for (const t of await chrome.tabs.query({ url: SPARROW + '/*' })) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['site.js'] }).catch(() => {}); });
