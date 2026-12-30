// Runs quietly on a permit page opened from Sparrow. It sends what is visible to Sparrow and types the permit number
// into the city's search box. All it adds is one small button for opening the next permit, and it never presses the city's own.
(async () => {
  if (globalThis.sparrowRun) return globalThis.sparrowRun();
  const TOP = window === window.top; if (!TOP && innerWidth * innerHeight < 90000) return; // small frames are ads and widgets
  let asked = false, then = '', job, was = '', sent = '', timer = 0, filled = false, bar = null, last = null, began = Date.now();
  const flat = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // Only what is visible. Anything still behind the city's "accept" step stays unread until the person accepts it.
  // Some cities show a permit in locked form boxes, whose contents are not part of the page's text. Boxes a person can type in are left out.
  const boxes = () => [...document.querySelectorAll('input,textarea,select')].filter(e => (e.readOnly || e.disabled) && e.offsetParent !== null && !/password|hidden|checkbox|radio|button|submit/.test(e.type) && e.value).slice(0, 200).map(e => `\n${(e.labels?.[0]?.innerText || e.ariaLabel || e.closest('div,td')?.previousElementSibling?.innerText || e.name || '').replace(/[\s:]+/g, ' ').trim().slice(0, 60)}: ${e.tagName === 'SELECT' ? e.selectedOptions[0]?.text : e.value}`).join('');
  const words = () => (document.body.innerText + boxes()).replace(/\t/g, '\n').replace(/[ \u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 300000);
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
  async function nextCity() {
    if (going) return; going = true; show('Opening the next city'); const r = await chrome.runtime.sendMessage({ do: 'city' }).catch(() => ({ error: 'Reload this page and try again' }));
    if (!r?.url) { going = false; then = ''; show(r?.error || 'Every city is done. Go back to Sparrow.'); }
  }
  // Says what to do on a page where nothing was found yet.
  function guide() {
    if (going || busy || bar || /just a moment|attention required/i.test(document.title)) return;
    const locked = [...document.querySelectorAll('input[type=password]')].some(e => e.offsetParent !== null);
    if (locked && !/applicant/i.test(document.body.innerText)) return show('This page asks for a sign-in. Look for a permit search that is open to everyone, or sign in yourself');
    if (job?.city) show(job.pdf ? `Open the page that lists ${job.city}'s permit PDFs, or open a PDF. Sparrow reads it from there` : `Search for recent permits. Sparrow adds each list as it shows`);
    else if (job?.leadId && !job.exact) show(filled ? `${job.no} is typed in. Press the city's Search, then open the permit` : `Find the permit search on this site. Sparrow types in ${job.no}`);
  }
  let act = next;
  function show(text, button, does = next) {
    if (!TOP) return; act = does;
    if (!bar) {
      const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' }); host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647';
      root.innerHTML = '<style>div{display:flex;gap:12px;align-items:center;background:#0f2233;color:#fff;font:600 15px system-ui,sans-serif;padding:8px;border-radius:12px;box-shadow:0 6px 24px #0005;min-height:40px}span:not(:empty){padding:0 8px}button{font:inherit;color:#fff;background:#0b60df;border:0;border-radius:8px;padding:11px 16px;cursor:pointer}button:hover{background:#0a52bf}button:focus-visible{outline:3px solid #9cc4ff}.c,.n{background:#2b4257}button[hidden]{display:none}</style><div role="status"><span></span><button class="c" hidden>Copy this page</button><button class="g"></button><button class="n" hidden></button></div>';
      bar = { host, say: root.querySelector('span'), go: root.querySelector('.g'), copy: root.querySelector('.c'), city: root.querySelector('.n') }; bar.city.addEventListener('click', e => { if (e.isTrusted) nextCity(); }); bar.copy.addEventListener('click', e => { if (e.isTrusted) copyPage(); }); bar.go.addEventListener('click', e => { if (e.isTrusted) act(); });
      document.addEventListener('keydown', e => { if (e.isTrusted && e.altKey && !e.repeat && e.code === 'KeyN' && !bar.go.hidden) { e.preventDefault(); act(); } }, true);
      document.documentElement.append(host);
    }
    bar.say.textContent = text; bar.city.hidden = !then || going; bar.city.textContent = then; bar.copy.hidden = true; bar.go.hidden = !button; bar.go.textContent = button || ''; bar.go.title = 'Alt+N';
  }
  // When a page can't be read, this puts its words on the clipboard so its layout can be looked at.
  const COPY = 'Copy this page';
  async function copyPage() { try { await navigator.clipboard.writeText(`${location.href}\n${document.title}\n\n${words().slice(0, 12000)}\n\nTables: ${JSON.stringify(tables().map(t => t.slice(0, 2))).slice(0, 4000)}`); show('Copied. Paste it to Claude'); } catch { show('Could not copy this page'); } }
  // The part of a permit page that has to be opened by the person before it shows names.
  const tab = () => [...document.querySelectorAll('a,button,[role=tab],li,h1,h2,h3')].filter(e => e.offsetParent !== null).map(e => e.innerText.trim()).find(t => /^(contacts?|applicant|people|more details|record info)$/i.test(t));
  function offer(r) {
    if (going || busy || offered || !r || !(r.exact !== undefined || r.list || r.saved || r.match || r.stranger) || /just a moment|attention required/i.test(document.title)) return; // leave the city's own checks alone
    if (r.saved && r.exact === undefined) return show(r.who ? 'Applicant saved' : 'Saved, but no person is named here', r.who ? '' : COPY, copyPage);
    if (r.stranger && !job?.leadId) return show('This permit is not in your Sparrow list', COPY, copyPage);
    if (r.match && r.exact === undefined) return tab() ? show(`Open "${tab()}" on this page to get the applicant`) : show('No applicant found on this page', COPY, copyPage);
    if (r.list && job?.city) return show(`${count(r.list.count, 'permit')} read, ${r.list.added} new. Go to the city's next page for more`);
    const n = r.left, more = n ? `Next permit (${n} left)` : '';
    if (r.down) show(r.error); else if (r.failed) show(r.error, more);
    else if (r.saved) show(r.who ? 'Applicant saved' : r.reach ? 'Saved, but no person is named here' : 'No applicant on this one', more);
    else if (job?.batch) r.exact ? show(`${r.exact} ${r.exact === 1 ? 'permit' : 'permits'} ready`, 'Open the first one') : show('Search for the last 60 days, then Sparrow takes it from here');
    else if (r.match && tab()) show(`Open "${tab()}" on this page to get the applicant`, n ? 'Skip to the next permit' : '');
    else if (r.match || Date.now() - began > 6000) show('', n ? 'Skip to the next permit' : '');
    if (r.quiet) show(`${r.quiet}'s permit pages name no applicant, so you can stop here`);
    else if (r.saved && !n) bar.say.textContent += '. This city is done.';
    if (r.saved && !r.who && !r.down && !r.failed) bar.copy.hidden = false; // its layout can be sent for a look
  }

  // ---------- a city page that links to its permit reports ----------
  const REPORT = /report|(weekly|monthly).{0,3}permits|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_ ,]*20\d\d/i, OTHER = /applic|checklist|fee|form\b|handout|guide|summary|instruct|submittal|inspection/i;
  const files = () => { const seen = new Map(); for (const a of document.querySelectorAll('a[href]')) { const name = a.textContent.replace(/\s+/g, ' ').trim().slice(0, 150); let u; try { u = new URL(a.href); } catch { continue; } const t = `${name} ${decodeURI(u.pathname).split('/').pop()}`; if (/^https:/.test(a.href) && /\.pdf$|DocumentCenter\/View\//i.test(u.pathname) && REPORT.test(t) && !OTHER.test(t)) seen.set(u.href.split('#')[0], name); } return [...seen].map(([url, name]) => ({ url, name })); };
  let offered = '', busy = false;
  async function reports() {
    if (!TOP || busy || going || /just a moment|attention required/i.test(document.title)) return; const f = files(), sig = f.map(x => x.url).join(); if (!f.length || sig === offered) return; offered = sig;
    offerReports(await chrome.runtime.sendMessage({ do: 'reports', files: f }).catch(() => null));
  }
  const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function offerReports(r, done = '') {
    const n = r?.fresh?.length; if (!r?.city) return;
    if (!n) return show(`${done}${r.city} is up to date`);
    if (r.open) show(`${done}${count(n, 'new report')}`, n === 1 ? 'Add it to Sparrow' : 'Add them all to Sparrow', () => addAll(n)); else show(`${done}${count(n, 'new report')}`, done ? 'Add the next one' : 'Add the newest one', () => addOne(r));
  }
  async function addAll(total) {
    if (busy) return; busy = true; let got = 0, left = total, r;
    do { show(`Reading reports, ${total - left} of ${total} done`); r = await chrome.runtime.sendMessage({ do: 'reports', files: files(), load: true }).catch(() => ({ error: 'Reload this page and try again' })); if (r.error) break; got += r.count; if (r.left >= left) break; left = r.left; } while (left);
    busy = false; show(r.error || (got ? `Done. ${count(got, 'permit')} read into Sparrow` : 'Those reports would not open')); 
  }
  // This city's files only open for people, so each press opens one.
  async function addOne(r) {
    if (busy) return; busy = true; const f = r.fresh[0]; show('Reading the report'); let x;
    try {
      const a = await fetch(f.url, { credentials: 'include' }), b = new Uint8Array(await a.arrayBuffer()); if (!a.ok || !new TextDecoder().decode(b.slice(0, 1024)).includes('%PDF')) throw 0;
      let t = ''; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode(...b.subarray(i, i + 32768));
      x = await chrome.runtime.sendMessage({ do: 'pdf', url: f.url, name: `${f.name} ${decodeURIComponent(new URL(f.url).pathname.split('/').pop())}`, city: r.city, data: btoa(t) });
    } catch { x = { error: 'That report would not open here. Click it on the page instead.' }; }
    busy = false; const rest = { ...r, fresh: r.fresh.slice(1) };
    if (x.error) return show(x.error, rest.fresh.length ? 'Try the next one' : '', () => addOne(rest)); offerReports(rest, `${count(x.list.count, 'permit')} read. `);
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
    if (!job && !asked && !/applicant|contractor|permit (number|no|#)|record/i.test(document.body.innerText)) return; // an ordinary city page
    const text = words(), sig = location.href + text.length; if (sig === sent) return; sent = sig;
    const r = await chrome.runtime.sendMessage({ do: 'capture', page: { url: location.href, title: document.title, text, tables: tables() } }).catch(() => ({ stop: true }));
    if (r?.stop) return clearInterval(timer);
    offer(r); last = r;
    if (r?.reach || r?.list) { const m = '✓ '; if (!document.title.startsWith(m)) document.title = m + document.title; }
  }
  async function run() {
    asked = globalThis.sparrowAsked; globalThis.sparrowAsked = false; clearInterval(timer); sent = '';
    const j = await chrome.runtime.sendMessage({ do: 'job' }).catch(() => null); job = j?.job; then = (job && j?.then) || ''; reports(); if (job) setTimeout(guide, 2500);
    if (!job && !asked && !/applicant|contractor|permit|record/i.test(document.body.innerText.slice(0, 20000)) && !document.querySelector('a[href*=".pdf"],a[href*="DocumentCenter"]')) await new Promise(r => setTimeout(r, 3000)); // slow pages
    look();
    // Permit pages fill in piece by piece, so look again whenever the words on screen settle.
    timer = setInterval(() => { if (document.hidden) return; const t = location.href + document.body.innerText.length; if (t !== was) { was = t; return; } reports(); look(); if (last && !bar) offer(last); }, 700);
  }
  globalThis.sparrowRun = run; run();
})();
