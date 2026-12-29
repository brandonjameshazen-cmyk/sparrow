// Passes messages between the page you have open and your own Sparrow. It never opens or reads a page by itself.
importScripts('config.js');
const S = chrome.storage.session;

async function call(path, body, type = 'application/json') {
  let r;
  try { r = await fetch(`${SPARROW}/api/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body }); }
  catch { return { error: 'Could not reach Sparrow. Check that it is running.' }; }
  const j = await r.json().catch(() => ({ error: 'Sparrow did not answer. Try again.' }));
  if (r.status === 401) return { error: 'Sign in to Sparrow first, then press Try again.', signin: true };
  return r.ok ? j : { error: j.error, choose: j.choose };
}
// A lead stays with its tab, and with any tab opened from it, so a click through to a company's website still knows who it is for.
const leadOf = async tab => { const k = 'tab' + tab.id, o = 'tab' + tab.openerTabId, v = await S.get([k, o]); return v[k] ?? (tab.openerTabId ? v[o] : null) ?? null; };
async function sendPdf(url, city) {
  let b;
  try { const r = await fetch(url, { credentials: 'include', cache: 'force-cache' }); if (!r.ok) throw 0; b = await r.arrayBuffer(); if (!new TextDecoder().decode(b.slice(0, 1024)).includes('%PDF')) throw 0; }
  catch { return { error: 'That file would not open here. Save it to your computer, then add it in Sparrow.' }; }
  return call(`report?name=${encodeURIComponent(decodeURIComponent(url.split(/[?#]/)[0].split('/').pop()))}&host=${encodeURIComponent(new URL(url).host)}${city ? `&city=${encodeURIComponent(city)}` : ''}`, b, 'application/pdf');
}
chrome.runtime.onMessage.addListener((m, { tab }, reply) => {
  (async () => {
    if (m.do === 'hello') {
      if (m.lead) await S.set({ ['tab' + tab.id]: m.lead });
      const leadId = m.lead || await leadOf(tab); if (leadId && !m.lead) await S.set({ ['tab' + tab.id]: leadId });
      return call('sync/page', { url: m.url, leadId });
    }
    if (m.do === 'pdf') return sendPdf(m.url, m.city);
    if (m.do === 'forget') { await S.remove('tab' + tab.id); return {}; }
    if (m.do === 'sparrow') { const [t] = await chrome.tabs.query({ url: SPARROW + '/*' }); if (t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); } else await chrome.tabs.create({ url: SPARROW }); return {}; }
    if (/^(read|pick|list|next)$/.test(m.do)) return call('sync/' + m.do, m.body);
    return { error: 'Unknown request' };
  })().then(reply, e => reply({ error: String(e.message || e) }));
  return true;
});
const mark = (tabId, text, title, color) => { chrome.action.setBadgeText({ tabId, text }); chrome.action.setBadgeBackgroundColor({ tabId, color }); chrome.action.setTitle({ tabId, title }); };
chrome.action.onClicked.addListener(async tab => {
  if (!/^https?:/.test(tab.url || '') || tab.url.startsWith(SPARROW)) return chrome.tabs.create({ url: SPARROW });
  const type = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.contentType }).then(r => r[0]?.result, () => null);
  if (type === 'application/pdf' || (!type && /\.pdf($|[?#])/i.test(tab.url))) {
    mark(tab.id, '…', 'Reading this PDF', '#0b60df');
    const r = await sendPdf(tab.url);
    if (r.choose) r.error = 'Save this PDF, then add it in Sparrow from the City check row.';
    return r.error ? mark(tab.id, '!', r.error, '#b3261e') : mark(tab.id, `+${r.added}`, `${r.city}: ${r.count} permits read, ${r.added} new`, '#13704a');
  }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { globalThis.sparrowAsked = true; } });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] });
});
chrome.tabs.onRemoved.addListener(id => S.remove('tab' + id));
// A Sparrow page that is already open should notice the helper without a reload.
chrome.runtime.onInstalled.addListener(async () => { for (const t of await chrome.tabs.query({ url: SPARROW + '/*' })) chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['site.js'] }).catch(() => {}); });
