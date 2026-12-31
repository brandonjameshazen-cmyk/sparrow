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
  const own = a => /\/permits?\/\d+\/\d|CapDetail\.aspx|#\/permit\/|[?&](permit|record|case)_?id=/i.test(a.href);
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
  let going = false, guided = false;
  async function next() {
    if (going) return; going = true; show('Opening the next permit'); const r = await chrome.runtime.sendMessage({ do: 'next' }).catch(() => ({ error: 'Reload this page and try again' }));
    if (!r?.url) { going = false; show(r?.down ? `${r.down}'s site is down right now` : r?.error || 'This city is done. Go back to Sparrow.'); }
  }
  async function nextCity() {
    if (going) return; going = true; show('Opening the next city'); const r = await chrome.runtime.sendMessage({ do: 'city' }).catch(() => ({ error: 'Reload this page and try again' }));
    if (!r?.url) { going = false; then = ''; show(r?.error || 'Every city is done. Go back to Sparrow.'); }
  }
  // ---------- the guide: a small card with the steps, and a ring around the thing to click ----------
  const shown = e => e && e.offsetParent !== null && !e.disabled && e.getClientRects().length, press = re => [...document.querySelectorAll('button,input[type=submit],input[type=button],a,[role=button]')].find(e => shown(e) && re.test((e.innerText || e.value || e.ariaLabel || e.title || '').trim()));
  const signIn = () => [...document.querySelectorAll('input[type=password]')].some(shown) && !/applicant/i.test(document.body.innerText);
  let ring = null, listed = 0, ready = 0, fresh = null;
  const nextPage = () => press(/^(next( page)?|next ?[>›»]|[>›»])$/i), searchKey = () => press(/^(search|submit|find|go|search permits?)$/i);
  /** What this page is for, as steps: [words, thing to click]. `at` is the step to do now. */
  function plan() {
    if (signIn()) return { at: 0, steps: [['This page asks for a sign-in. Look for a permit search that is open to everyone, or sign in yourself']] };
    const f = fresh || (job?.pdf && !files().length);
    if (f) {
      const link = fresh?.fresh?.[0] && [...document.querySelectorAll('a[href]')].find(a => urlOf(a) === fresh.fresh[0].url && shown(a));
      const city = fresh?.city || job.city, there = !!files().length;
      return { at: !there ? 0 : busy ? 2 : fresh?.fresh?.length ? 1 : 3, steps: [[`Open the page with ${city}'s monthly reports`, there ? null : press(/(construction|permit|building|activity).{0,20}reports?/i)], [fresh && !fresh.open ? 'Press the blue button below to read the newest report' : 'Press a blue button below, or click a month yourself', link], ['Sparrow reads the reports']] };
    }
    if (job?.city || job?.batch) {
      const boxes = inputs().length > 0, key = searchKey(), more = nextPage();
      if (job.batch && ready) return { at: 2, steps: [['Open the permit search'], ['Press Search'], ['Press "Open the first one" below. After that, press Next permit on each page']] };
      return { at: listed ? 2 : boxes && key ? 1 : 0, steps: [['Open the permit search', boxes ? null : press(/^(search|find|look ?up|view).{0,20}permits?|permit search$/i)], [`Press Search.${filled ? ' The last 60 days are filled in.' : ' Pick building permits and the last 60 days if it asks.'}`, key], [listed && !more ? `${count(listed, 'permit')} read. That is the whole list` : 'Go to the next page. Sparrow reads each one', more]] };
    }
    if (job?.leadId && !job.exact) {
      const row = document.querySelector('[data-sparrow]'), key = searchKey();
      return { at: row ? 2 : filled ? 1 : 0, steps: [['Open the permit search', filled ? null : press(/^(search|find|look ?up|view).{0,20}permits?|permit search$/i)], [`Press Search. ${job.no} is typed in`, key], ['Open the permit with the ring', row?.querySelector('a[href]') || row], ['Sparrow saves the applicant']] };
    }
    return null;
  }
  function circle(e) {
    if (!e || !TOP) { ring?.remove(); ring = null; return; }
    if (!ring) { ring = document.createElement('div'); ring.style.cssText = 'all:initial;position:fixed;z-index:2147483646;pointer-events:none;border:3px solid #0b60df;border-radius:8px;box-shadow:0 0 0 4px #0b60df40;box-sizing:border-box'; document.documentElement.append(ring); ring.scrolled = null; }
    if (ring.scrolled !== e) { ring.scrolled = e; const r = e.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) e.scrollIntoView({ block: 'center' }); }
    const r = e.getBoundingClientRect(); Object.assign(ring.style, { left: r.left - 6 + 'px', top: r.top - 6 + 'px', width: r.width + 12 + 'px', height: r.height + 12 + 'px' });
  }
  function guide() {
    if (!TOP || going || /just a moment|attention required/i.test(document.title)) return circle(null);
    const p = plan(); if (!p) return circle(null); if (!bar) show('');
    circle(p.steps[p.at]?.[1]);
    const sig = p.at + p.steps.map(x => x[0]).join(); if (bar.steps.dataset.sig === sig) return; bar.steps.dataset.sig = sig;
    bar.steps.replaceChildren(...p.steps.map(([t], i) => { const li = document.createElement('li'); li.textContent = t; li.className = i < p.at ? 'done' : i === p.at ? 'now' : ''; return li; }));
    bar.steps.hidden = false; bar.top.textContent = job?.city || fresh?.city ? `Sparrow, ${job?.city || fresh.city}` : 'Sparrow';
  }
  let act = next, act2 = null;
  function show(text, button, does = next, second = '', does2 = null) {
    if (!TOP) return; act = does; act2 = does2;
    if (!bar) {
      const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' }); host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647';
      root.innerHTML = '<style>:host{color-scheme:light}div{box-sizing:border-box;width:300px;max-width:calc(100vw - 40px);display:flex;flex-direction:column;gap:8px;background:#0f2233;color:#fff;font:500 15px/1.4 system-ui,sans-serif;padding:14px;border-radius:14px;box-shadow:0 6px 24px #0005}b{font-weight:700}span:empty,[hidden]{display:none!important}ol{margin:0;padding:0;list-style:none;counter-reset:n;display:grid;gap:8px}li{counter-increment:n;display:grid;grid-template-columns:26px 1fr;color:#a9bccb}li:before{content:counter(n);width:20px;height:20px;border-radius:50%;background:#2b4257;color:#fff;font:700 12px/20px system-ui,sans-serif;text-align:center}.now{color:#fff;font-weight:600}.now:before{background:#0b60df}.done:before{content:"✓";background:#157a4e}button{font:600 15px system-ui,sans-serif;color:#fff;background:#0b60df;border:0;border-radius:8px;padding:12px 14px;min-height:44px;cursor:pointer}button:hover{filter:brightness(1.12)}button:focus-visible{outline:3px solid #9cc4ff}.c,.n,.s{background:#2b4257}</style><div role="status"><b>Sparrow</b><ol hidden></ol><span></span><button class="c" hidden>Copy this page</button><button class="n" hidden></button><button class="s" hidden></button><button class="g"></button></div>';
      const $ = q => root.querySelector(q); bar = { host, top: $('b'), steps: $('ol'), say: $('span'), go: $('.g'), copy: $('.c'), city: $('.n'), two: $('.s') };
      for (const [b, f] of [[bar.city, () => nextCity()], [bar.copy, () => copyPage()], [bar.go, () => act()], [bar.two, () => act2?.()]]) b.addEventListener('click', e => { if (e.isTrusted) f(); });
      document.addEventListener('keydown', e => { if (e.isTrusted && e.altKey && !e.repeat && e.code === 'KeyN' && !bar.go.hidden) { e.preventDefault(); act(); } }, true);
      document.documentElement.append(host);
    }
    bar.say.textContent = text; bar.city.hidden = !then || going; bar.city.textContent = then; bar.copy.hidden = true; bar.go.hidden = !button; bar.go.textContent = button || ''; bar.go.title = 'Alt+N'; bar.two.hidden = !second; bar.two.textContent = second;
  }
  // When a page can't be read, this puts its words on the clipboard so its layout can be looked at.
  const COPY = 'Copy this page';
  async function copyPage() { try { await navigator.clipboard.writeText(`${location.href}\n${document.title}\n\n${words().slice(0, 12000)}\n\nTables: ${JSON.stringify(tables().map(t => t.slice(0, 2))).slice(0, 4000)}`); show('Copied. Paste it to Claude'); } catch { show('Could not copy this page'); } }
  // The part of a permit page that has to be opened by the person before it shows names.
  const tab = () => [...document.querySelectorAll('a,button,[role=tab],li,h1,h2,h3')].filter(e => e.offsetParent !== null).map(e => e.innerText.trim()).find(t => /^(contacts?|applicant|people|more details|record info)$/i.test(t));
  function offer(r) {
    if (job?.batch && r?.exact) ready = r.exact;
    if (going || busy || offered || learning || !r || !(r.exact !== undefined || r.list || r.saved || r.match || r.stranger) || /just a moment|attention required/i.test(document.title)) return; // leave the city's own checks alone
    if (r.saved && r.exact === undefined) return show(r.who ? 'Applicant saved' : 'Saved, but no person is named here', r.who ? '' : COPY, copyPage);
    if (r.stranger && !job?.leadId) return show('This permit is not in your Sparrow list', COPY, copyPage);
    if (r.match && r.exact === undefined) return tab() ? show(`Open "${tab()}" on this page to get the applicant`) : show('No applicant found on this page', COPY, copyPage);
    if (r.list && job?.city) { listed += r.list.count; return show(`${count(r.list.count, 'permit')} read, ${r.list.added || 'none'} new${r.exact ? '. Open them one by one to get the applicants' : ''}`, r.exact ? `Open the first one (${r.exact})` : ''); }
    const n = r.left, more = n ? `Next permit (${n} left)` : '';
    if (r.down) show(r.error); else if (r.failed) show(r.error, more);
    else if (r.saved) show(r.who ? 'Applicant saved' : r.reach ? 'Saved, but no person is named here' : 'No applicant on this one', more);
    else if (job?.batch) r.exact ? show(`${r.exact} ${r.exact === 1 ? 'permit' : 'permits'} ready`, 'Open the first one') : show('');
    else if (r.match && tab()) show(`Open "${tab()}" on this page to get the applicant`, n ? 'Skip to the next permit' : '');
    else if (r.match || r.own || Date.now() - began > 6000) {
      const page = r.match || r.own || r.stranger;
      show(!page ? '' : r.old ? 'This permit is older than six months, so it was not saved' : r.match ? 'No name or company found on this page' : r.stranger ? `This is not permit ${job?.no || 'you picked'}` : 'Sparrow could not read this page', n ? 'Skip to the next permit' : ''); if (page && !r.old) bar.copy.hidden = false;
    }
    if (r.quiet) show(`${r.quiet}'s permit pages name no applicant, so you can stop here`);
    else if (r.saved && !n) bar.say.textContent += '. This city is done.';
    if (r.saved && !r.who && !r.down && !r.failed) bar.copy.hidden = false; // its layout can be sent for a look
  }

  // ---------- a city page that links to its permit reports ----------
  const REPORT = /report|(weekly|monthly).{0,3}permits|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-_ ,]*20\d\d/i, OTHER = /applic|checklist|fee|form\b|handout|guide|summary|instruct|submittal|inspection/i;
  const urlOf = a => (a.dataset.docaccessSourceUrl || a.href).split('#')[0]; // some pages wrap their PDF links in a viewer
  const files = () => { const seen = new Map(); for (const a of document.querySelectorAll('a[href]')) { const name = a.textContent.replace(/\s+/g, ' ').trim().slice(0, 150); let u; try { u = new URL(urlOf(a)); } catch { continue; } const t = `${name} ${decodeURI(u.pathname).split('/').pop()}`; if (u.protocol === 'https:' && /\.(pdf|csv)$|DocumentCenter\/View\//i.test(u.pathname) && REPORT.test(t) && !OTHER.test(t)) seen.set(u.href.split('#')[0], name); } return [...seen].map(([url, name]) => ({ url, name })); };
  let offered = '', busy = false;
  async function reports() {
    if (!TOP || busy || going || /just a moment|attention required/i.test(document.title)) return; const f = files(), sig = f.map(x => x.url).join(); if (!f.length || sig === offered) return; offered = sig;
    const r = await chrome.runtime.sendMessage({ do: 'reports', files: f }).catch(() => null); if (r?.city) fresh = r; offerReports(r); marks(r);
  }
  const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  // Each report on the page says whether Sparrow has it.
  function marks(r) { for (const a of document.querySelectorAll('a[href]')) if (r?.had?.includes(urlOf(a)) && !a.dataset.sparrowRead) { a.dataset.sparrowRead = 1; const t = document.createElement('span'); t.textContent = ' ✓ In Sparrow'; t.style.cssText = 'color:#157a4e;font-weight:600'; a.after(t); } }
  const dayAgo = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), YEAR = `${new Date().getFullYear()}-01-01`;
  function offerReports(r, done = '') {
    const n = r?.fresh?.length; if (!r?.city) return;
    if (!n) return r.again?.length ? show(`${done}${r.city} is up to date. The last ${count(r.again.length, 'report')} ${r.again.length === 1 ? 'is' : 'are'} in Sparrow`, 'Read them again', () => addAll(r.again.length, null, r.again)) : show(`${done}${r.city} is up to date`);
    if (r.days && r.open) return show(`${done}${count(n, 'new report')}`, `Read the last ${Math.round(r.days / 30)} months (${r.again.length})`, () => addAll(r.again.length, null, r.again));
    if (r.open) {
      const near = r.fresh.filter(f => f.at >= dayAgo(60)).length, year = r.fresh.filter(f => f.at >= YEAR).length;
      if (near && year > near) show(`${done}${count(year, 'new report')} this year`, `Read the last 60 days (${near})`, () => addAll(near, dayAgo(60)), `Read all of this year (${year})`, () => addAll(year, YEAR));
      else show(`${done}${count(n, 'new report')}`, n === 1 ? 'Read it into Sparrow' : `Read all ${n}`, () => addAll(n));
    } else show(`${done}${count(n, 'new report')}`, done ? 'Add the next one' : 'Add the newest one', () => addOne(r));
  }
  async function addAll(total, since, only) {
    if (busy) return; busy = true; let got = 0, fresher = 0, left = total, r;
    do { show(`Reading reports, ${total - left} of ${total} done`); r = await chrome.runtime.sendMessage({ do: 'reports', files: only || files(), load: true, since, again: !!only }).catch(() => ({ error: 'Reload this page and try again' })); if (r.error) break; got += r.count; fresher += r.added || 0; if (r.left >= left) break; left = r.left; } while (left);
    // The city turned Sparrow away, so the reports asked for are read here instead.
    if (!got && only) for (const [i, f] of only.entries()) { show(`Reading reports, ${i} of ${only.length} done`); const x = await take(f, fresh.city); if (x.list) { got += x.list.count; fresher += x.list.added; r = {}; } }
    busy = false; show(r.error || (got ? `Done. ${count(got, 'permit')} read, ${fresher || 'none'} new` : 'Those reports would not open')); again();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && fresh && !busy) again().then(() => offerReports(fresh)); }); // back from a report opened in another tab
  async function again() { const r = await chrome.runtime.sendMessage({ do: 'reports', files: files() }).catch(() => null); if (r?.city) { fresh = r; marks(r); } }
  // A click on a report's own link reads that one too, however the page shows it.
  document.addEventListener('click', e => { if (!e.isTrusted || !fresh || busy) return; const a = e.target.closest?.('a[href]'), f = a && files().find(x => x.url === urlOf(a)); if (f) readOne(f); }, true);
  async function readOne(f) {
    if (fresh.open) {
      busy = true; show(`Reading ${f.name || 'the report'}`); const x = await chrome.runtime.sendMessage({ do: 'reports', files: [f], load: true, again: true }).catch(() => null); busy = false;
      if (x?.files) { fresh = { ...fresh, fresh: fresh.fresh.filter(y => y.url !== f.url), had: [...(fresh.had || []), f.url] }; marks(fresh); return offerReports(fresh, `${count(x.count, 'permit')} read, ${x.added || 'none'} new. `); }
    }
    return addOne({ ...fresh, fresh: [f, ...fresh.fresh.filter(y => y.url !== f.url)] });
  }
  /** Reads one report right here in the browser and passes it on. */
  async function take(f, city) {
    let x;
    try {
      const at = new URL(f.url); if (at.host.replace(/^www\./, '') === location.host.replace(/^www\./, '')) at.host = location.host; const a = await fetch(at.href, { credentials: 'include' }), b = new Uint8Array(await a.arrayBuffer()); const top = new TextDecoder().decode(b.slice(0, 1024)); if (!a.ok || !(top.includes('%PDF') || (/\.csv$/i.test(at.pathname) && !/^\s*</.test(top)))) throw 0;
      let t = ''; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode(...b.subarray(i, i + 32768));
      x = await chrome.runtime.sendMessage({ do: 'pdf', url: f.url, name: `${f.name} ${decodeURIComponent(new URL(f.url).pathname.split('/').pop())}`, city, data: btoa(t) });
    } catch { x = { error: 'That report would not open here. Click it on the page instead.' }; }
    return x;
  }
  // This city's files only open for people, so each press opens one.
  async function addOne(r) {
    if (busy) return; busy = true; const f = r.fresh[0]; show('Reading the report'); const x = await take(f, r.city);
    busy = false; const rest = { ...r, fresh: r.fresh.slice(1), had: [...(r.had || []), ...(x.error ? [] : [f.url])] }; fresh = rest; marks(rest);
    if (x.error) return show(x.error, rest.fresh.length ? 'Try the next one' : '', () => addOne(rest)); offerReports(rest, `${count(x.list.count, 'permit')} read. `);
  }
  function fill() {
    if (!filled && (job?.batch || (job?.city && !job.pdf))) {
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
    for (const t of document.querySelectorAll('table,[role=grid]')) for (const [r, cells] of rowsOf(t)) if (!r.dataset.sparrow && cells.some(c => { const v = flat(c.innerText); return v.length > 3 && (v === flat(job.no) || v === flat(job.address)); })) { r.dataset.sparrow = 1; return; }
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
  /** The toolbar button on a page nobody opened from Sparrow. A new city is looked over, named, and remembered. True when this page is one Sparrow can now guide you through. */
  async function learn() {
    const f = files(), kind = f.length ? 'files' : 'search', r = await chrome.runtime.sendMessage({ do: 'site', files: f, kind }).catch(() => null);
    if (r?.city) return true; if (!r?.fresh) return false;
    const box = inputs().length && searchKey(), list = tables().some(t => t.some(x => Object.keys(x).some(k => /permit/i.test(k)))); if (!f.length && !box && !list) return false;
    const what = f.length ? `This page lists ${count(f.length, 'report')} to download` : box ? 'This page is a permit search' : 'This page is a list of permits', add = c => async () => { show(`Learning ${c}'s page`); const x = await chrome.runtime.sendMessage({ do: 'site', files: f, kind, add: c }).catch(() => null); if (x?.city) { globalThis.sparrowAsked = false; offered = ''; run(); } else show(x?.error || 'Reload this page and try again'); };
    const [one, two] = r.guess; one ? show(`New site. ${what}. Which city is it?`, `Add ${one}`, add(one), two ? `Add ${two}` : '', two && add(two)) : show(`New site. ${what}. To add it, copy its address into Sparrow, under Settings.`); learning = true; return false;
  }
  let learning = false;
  async function run() {
    asked = globalThis.sparrowAsked; globalThis.sparrowAsked = false; learning = false; clearInterval(timer); sent = '';
    let j = await chrome.runtime.sendMessage({ do: 'job' }).catch(() => null); if (asked && TOP) { if (await learn()) j = await chrome.runtime.sendMessage({ do: 'job' }).catch(() => null); else if (learning) j = null; } job = j?.job; then = (job && j?.then) || ''; reports(); if (job) setTimeout(() => { guided = true; guide(); }, 1500);
    if (!job && !asked && !/applicant|contractor|permit|record/i.test(document.body.innerText.slice(0, 20000)) && !document.querySelector('a[href*=".pdf"],a[href*="DocumentCenter"]')) await new Promise(r => setTimeout(r, 3000)); // slow pages
    look();
    // Permit pages fill in piece by piece, so look again whenever the words on screen settle.
    timer = setInterval(() => { if (document.hidden) return; if (guided || fresh) guide(); const t = location.href + document.body.innerText.length; if (t !== was) { was = t; return; } reports(); look(); if (last && !bar) offer(last); }, 700);
  }
  globalThis.sparrowRun = run; run();
})();
