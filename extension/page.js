// Runs quietly on a permit page opened from Sparrow. It sends what is visible to Sparrow and types the permit number
// into the city's search box. It adds nothing to the page, and it never presses the city's buttons.
(async () => {
  if (globalThis.sparrowRun) return globalThis.sparrowRun();
  let job, was = '', sent = '', timer = 0, filled = false;
  const flat = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // Only what is visible. Anything still behind the city's "accept" step stays unread until the person accepts it.
  const words = () => document.body.innerText.replace(/\t/g, '\n').replace(/[ \u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 300000);
  const own = a => /\/permit\/\d+\/|CapDetail\.aspx|#\/permit\/|[?&](permit|record|case)_?id=/i.test(a.href);
  const rowsOf = t => [...t.querySelectorAll('tr,[role=row]')].map(r => [r, [...r.querySelectorAll('td,th,[role=gridcell],[role=cell],[role=columnheader]')]]);
  const tables = () => [...document.querySelectorAll('table,[role=grid],[role=table]')].filter(t => !t.querySelector('table') && t.offsetParent !== null).slice(0, 60).map(t => {
    const rows = rowsOf(t).map(x => x[1]), h = rows.findIndex(r => r.length > 2); if (h < 0) return [];
    const heads = rows[h].map(c => c.innerText.replace(/\s+/g, ' ').trim());
    return rows.slice(h + 1, h + 601).filter(r => r.length === heads.length).map(r => {
      const o = {}; r.forEach((c, j) => { if (heads[j]) o[heads[j]] ??= c.innerText.replace(/\s+/g, ' ').trim().slice(0, 400); });
      const links = r.flatMap(c => [...c.querySelectorAll('a[href]')]).filter(a => /^https:/.test(a.href)), a = links.find(own) || links.find(a => !/request|inspection|new-/i.test(a.href + a.textContent)); if (a) o.link = a.href;
      return o;
    });
  }).filter(t => t.length);

  function fill() {
    if (filled || !job?.leadId || job.exact || !job.no) return;
    const label = e => `${e.id} ${e.name} ${e.placeholder} ${e.ariaLabel || ''} ${e.labels?.[0]?.innerText || ''}`, open = [...document.querySelectorAll('input')].filter(e => /^(text|search)$/.test(e.type) && e.offsetParent !== null && !e.value && !e.readOnly && !e.disabled && !/date|code|password|email|phone/i.test(label(e)));
    const box = open.find(e => /permit.{0,3}(no|num|#)|record.{0,3}(no|num|#)/i.test(label(e))) || open.find(e => /search|keyword/i.test(label(e))); if (!box) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, job.no);
    for (const e of ['input', 'change']) box.dispatchEvent(new Event(e, { bubbles: true })); filled = true; box.focus();
  }
  function point() { // the right row in a long list
    if (!job?.leadId || job.exact) return;
    for (const t of document.querySelectorAll('table,[role=grid]')) for (const [r, cells] of rowsOf(t)) if (!r.dataset.sparrow && cells.some(c => { const v = flat(c.innerText); return v.length > 3 && (v === flat(job.no) || v === flat(job.address)); })) { r.dataset.sparrow = 1; r.style.outline = '3px solid #0b60df'; r.scrollIntoView({ block: 'center' }); return; }
  }
  async function look() {
    fill(); point();
    const text = words(), sig = location.href + text.length; if (sig === sent) return; sent = sig;
    const r = await chrome.runtime.sendMessage({ do: 'capture', page: { url: location.href, title: document.title, text, tables: tables() } }).catch(() => ({ stop: true }));
    if (r?.stop) return clearInterval(timer);
    if (r?.reach || r?.list) { const m = '✓ '; if (!document.title.startsWith(m)) document.title = m + document.title; }
  }
  async function run() {
    const asked = globalThis.sparrowAsked; globalThis.sparrowAsked = false; clearInterval(timer); sent = '';
    job = (await chrome.runtime.sendMessage({ do: 'job' }).catch(() => null))?.job; if (!job && !asked) return; // not opened from Sparrow
    look();
    // Permit pages fill in piece by piece, so look again whenever the words on screen settle.
    timer = setInterval(() => { if (document.hidden) return; const t = location.href + document.body.innerText.length; if (t !== was) { was = t; return; } look(); }, 700);
  }
  globalThis.sparrowRun = run; run();
})();
