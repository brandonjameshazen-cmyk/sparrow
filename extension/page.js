// Runs quietly on a permit page opened from Sparrow. It sends what is visible to Sparrow and types the permit number
// into the city's search box. All it adds is one small button for opening the next permit, and it never presses the city's own.
(async () => {
  if (globalThis.sparrowRun) return globalThis.sparrowRun();
  let job, was = '', sent = '', timer = 0, filled = false, bar = null, last = null, began = Date.now();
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

  const label = e => `${e.id} ${e.name} ${e.placeholder} ${e.ariaLabel || ''} ${e.labels?.[0]?.innerText || ''}`, put = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); for (const x of ['input', 'change']) e.dispatchEvent(new Event(x, { bubbles: true })); };
  const inputs = () => [...document.querySelectorAll('input')].filter(e => /^(text|search|date)$/.test(e.type) && e.offsetParent !== null && !e.readOnly && !e.disabled);
  // One small button in the corner. No lead details are ever shown here; those are in Sparrow.
  let going = false;
  async function next() {
    if (going) return; going = true; show('Opening the next permit'); const r = await chrome.runtime.sendMessage({ do: 'next' }).catch(() => ({ error: 'Reload this page and try again' }));
    if (!r?.url) { going = false; show(r?.down ? `${r.down}'s site is down right now` : r?.error || 'This city is done. Go back to Sparrow.'); }
  }
  function show(text, button) {
    if (!bar) {
      const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' }); host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647';
      root.innerHTML = '<style>div{display:flex;gap:12px;align-items:center;background:#0f2233;color:#fff;font:600 15px system-ui,sans-serif;padding:8px;border-radius:12px;box-shadow:0 6px 24px #0005;min-height:40px}span:not(:empty){padding:0 8px}button{font:inherit;color:#fff;background:#0b60df;border:0;border-radius:8px;padding:11px 16px;cursor:pointer}button:hover{background:#0a52bf}button:focus-visible{outline:3px solid #9cc4ff}button[hidden]{display:none}</style><div role="status"><span></span><button></button></div>';
      bar = { host, say: root.querySelector('span'), go: root.querySelector('button') }; bar.go.addEventListener('click', e => { if (e.isTrusted) next(); });
      document.addEventListener('keydown', e => { if (e.isTrusted && e.altKey && !e.repeat && e.code === 'KeyN' && !bar.go.hidden) { e.preventDefault(); next(); } }, true);
      document.documentElement.append(host);
    }
    bar.say.textContent = text; bar.go.hidden = !button; bar.go.textContent = button || ''; bar.go.title = 'Alt+N';
  }
  function offer(r) {
    if (going || !r || r.exact === undefined || /just a moment|attention required/i.test(document.title)) return; // leave the city's own checks alone
    const n = r.left, more = n ? `Next permit (${n} left)` : '';
    if (r.down) show(r.error); else if (r.failed) show(r.error, more);
    else if (r.saved) show(r.reach ? 'Saved to Sparrow' : 'No phone or email on this one', more);
    else if (job.batch) r.exact ? show(`${r.exact} ${r.exact === 1 ? 'permit' : 'permits'} ready`, 'Open the first one') : show('Search for the last 60 days, then Sparrow takes it from here');
    else if (r.match || Date.now() - began > 6000) show('', n ? 'Skip to the next permit' : '');
    if (r.saved && !n) bar.say.textContent += '. This city is done.';
  }

  function fill() {
    if (!filled && job?.batch) {
      const d = inputs().filter(e => /date/i.test(label(e) + e.type)), at = [d.find(e => /start|from|begin/i.test(label(e))), d.find(e => /end|\bto\b|thru|through/i.test(label(e)))]; if (!at[0]) return; filled = true;
      at.forEach((e, i) => { if (!e || (e.value && i)) return; const t = new Date(Date.now() - (i ? 0 : 60 * 864e5)), p = x => String(x).padStart(2, '0'); put(e, e.type === 'date' ? `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}` : `${p(t.getMonth() + 1)}/${p(t.getDate())}/${t.getFullYear()}`); });
      return;
    }
    if (filled || !job?.leadId || job.exact || !job.no) return;
    const open = inputs().filter(e => e.type !== 'date' && !e.value && !/date|code|password|email|phone/i.test(label(e)));
    const box = open.find(e => /permit.{0,3}(no|num|#)|record.{0,3}(no|num|#)/i.test(label(e))) || open.find(e => /search|keyword/i.test(label(e))); if (!box) return;
    put(box, job.no); filled = true; box.focus();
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
    offer(r); last = r;
    if (r?.reach || r?.list) { const m = '✓ '; if (!document.title.startsWith(m)) document.title = m + document.title; }
  }
  async function run() {
    const asked = globalThis.sparrowAsked; globalThis.sparrowAsked = false; clearInterval(timer); sent = '';
    job = (await chrome.runtime.sendMessage({ do: 'job' }).catch(() => null))?.job; if (!job && !asked) return; // not opened from Sparrow
    look();
    // Permit pages fill in piece by piece, so look again whenever the words on screen settle.
    timer = setInterval(() => { if (document.hidden) return; const t = location.href + document.body.innerText.length; if (t !== was) { was = t; return; } look(); if (last && !bar) offer(last); }, 700);
  }
  globalThis.sparrowRun = run; run();
})();
