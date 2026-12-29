// Shows a small Sparrow panel on a permit page you opened. It reads what is on the page and never clicks or moves on by itself.
(() => {
  if (globalThis.sparrowPanel) return globalThis.sparrowPanel();
  const send = (what, extra = {}) => chrome.runtime.sendMessage({ do: what, ...extra }).catch(() => ({ error: 'The Sparrow helper was updated. Reload this page.' }));
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null && k !== false)); return e; };
  const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' }), css = new CSSStyleSheet();
  css.replaceSync(`:host{all:initial}*{box-sizing:border-box}
  .p{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:340px;max-width:calc(100vw - 24px);max-height:min(560px,calc(100vh - 36px));overflow:auto;background:#fff;color:#0f2638;border:1px solid #dfe6ef;border-radius:16px;box-shadow:0 14px 40px #0f263838;padding:16px;font:15px/1.45 system-ui,sans-serif;display:grid;gap:12px}
  .h{display:flex;align-items:center;gap:8px;font-weight:700}.h svg{height:17px;width:31px;fill:#0b60df}.h span{flex:1}.x{border:0;background:none;font:inherit;color:#4f6679;cursor:pointer;padding:4px 6px}
  b{font-weight:650}.m{color:#4f6679;font-size:13px}.ok{color:#13704a;font-weight:650}.bad{color:#b3261e}.r{display:flex;gap:8px;flex-wrap:wrap}
  button.b,a.b{font:inherit;font-weight:600;border-radius:10px;padding:10px 14px;cursor:pointer;border:1px solid #c6d2e1;background:#fff;color:#0f2638;text-decoration:none;text-align:center}button.b.main,a.b.main{background:#0b60df;border-color:#0b60df;color:#fff;flex:1}
  button.n{font:inherit;text-align:left;border:1px solid #c6d2e1;background:#fff;color:#0f2638;border-radius:10px;padding:9px 12px;cursor:pointer;display:grid;width:100%}button.n b{color:#0652c4}button.n:hover,button.b:hover{border-color:#0b60df}
  :focus-visible{outline:3px solid #9dc1f7;outline-offset:2px}.l{display:grid;gap:6px}`);
  root.adoptedStyleSheets = [css];
  const box = el('div', { className: 'p', role: 'region', ariaLabel: 'Sparrow' }); root.append(box);
  let info, busy = false, over = false, watcher = 0;
  const bird = () => { const n = t => document.createElementNS('http://www.w3.org/2000/svg', t), v = n('svg'), q = n('path'); v.setAttribute('viewBox', '285 439 752 410'); v.setAttribute('aria-hidden', 'true'); q.setAttribute('d', 'M285 439H668C735 439 785 468 841 518C848 524 853 523 860 519C905 498 952 501 993 529C1008 538 1023 550 1037 560C1000 558 965 570 932 602L790 743C720 815 650 849 575 849H290L462 690C512 643 555 624 604 624L887 626C862 598 832 587 800 587C700 584 620 586 520 586C480 586 450 575 420 550Z'); v.append(q); return v; };
  const btn = (text, fn, cls = 'b') => el('button', { className: cls, textContent: text, onclick: fn });
  function show(...kids) {
    if (!host.isConnected) document.documentElement.append(host);
    box.replaceChildren(el('div', { className: 'h' }, bird(), el('span', { textContent: 'Sparrow' }), btn('Close', () => { clearInterval(watcher); host.remove(); }, 'x')), ...kids.filter(Boolean));
  }
  const line = (t, cls = '') => el('div', { textContent: t, className: cls });
  const about = () => info.lead && el('div', {}, el('b', { textContent: info.lead.who || info.lead.title }), line([info.lead.who && info.lead.title, info.lead.address, info.lead.city].filter(Boolean).join(', '), 'm'));

  // Only what is visible. Anything still behind the city's "accept" step stays unread until the person accepts it.
  const words = () => document.body.innerText.replace(/\t/g, '\n').replace(/[ \u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 300000);
  const tables = () => [...document.querySelectorAll('table,[role=grid],[role=table]')].filter(t => !t.querySelector('table')).slice(0, 60).map(t => {
    const rows = [...t.querySelectorAll('tr,[role=row]')].map(r => [...r.querySelectorAll('td,th,[role=gridcell],[role=cell],[role=columnheader]')]), h = rows.findIndex(r => r.length > 2);
    if (h < 0) return [];
    const heads = rows[h].map(c => c.innerText.replace(/\s+/g, ' ').trim());
    return rows.slice(h + 1, h + 601).filter(r => r.length === heads.length).map((r, i) => { const o = {}; r.forEach((c, j) => { if (heads[j]) o[heads[j]] ??= c.innerText.replace(/\s+/g, ' ').trim().slice(0, 400); }); const a = r.map(c => c.querySelector('a[href^="http"],a[href^="/"],a[href*="CapDetail"]')).find(Boolean); if (a && /^https:/.test(a.href)) o.link = a.href; return o; });
  }).filter(t => t.length);

  const nextRow = (r, extra) => { const go = r.next ? el('a', { className: 'b main', textContent: `Next lead (${r.left} left)`, href: r.next }) : btn('All done. Back to Sparrow', () => send('sparrow'), 'b main'); setTimeout(() => go.focus({ preventScroll: true }), 50); return el('div', { className: 'r' }, go, extra); };
  const skip = () => btn('Skip', async () => { const r = await send('next', { body: { skip: info.lead.id } }); r.next ? location.assign(r.next) : done('Nothing left to sync.', r); });
  function done(text, r, extra) { over = true; clearInterval(watcher); show(line(text, 'ok'), about(), ...(extra || []), nextRow(r)); }
  const fail = (r, again) => show(line(r.error, 'bad'), el('div', { className: 'r' }, btn('Try again', again, 'b main'), r.signin && btn('Open Sparrow', () => send('sparrow'))));

  function choose(list) {
    const pick = async n => { const x = await send('pick', { body: { leadId: info.lead.id, phone: n.phone, email: n.email } }); if (x.error) return fail(x, () => pick(n)); x.next ? location.assign(x.next) : done('Saved.', x); };
    show(about(), list.length ? line('Click the right number to save it and go to the next lead.', 'm') : line(info.mode === 'permit' ? 'No phone or email showing yet. If the city asks you to accept something first, do that and Sparrow looks again.' : 'No phone number on this page. Open the company\'s website, then press the Sparrow button in your toolbar.', 'm'),
      list.length ? el('div', { className: 'l' }, ...list.map(n => { const b = btn('', () => pick(n), 'n'); b.append(el('b', { textContent: n.phone || n.email }), n.near ? line(n.near, 'm') : ''); return b; })) : null,
      el('div', { className: 'r' }, info.mode === 'permit' && el('a', { className: 'b', textContent: 'Look up number', href: info.lookup }), skip()));
  }
  async function readPermit(last) {
    if (busy || over) return; busy = true;
    const r = await send('read', { body: { url: location.href, leadId: info.lead?.id, text: words() } }); busy = false;
    if (over) return; if (r.error) { clearInterval(watcher); return fail(r, start); }
    if (r.lead) info.lead = r.lead;
    if (r.saved && r.reach) return done(r.also ? `Synced. Also filled in ${r.also} more ${r.also === 1 ? 'lead' : 'leads'} by this company.` : 'Synced.', r, r.contacts.slice(0, 4).map(c => line([c.name || c.company, c.phone, c.email].filter(Boolean).join(', '))));
    if ((r.saved || last) && r.match) return choose(r.numbers || []); // keeps watching, in case the page is still to be accepted
    if (last || !box.dataset.wait) { box.dataset.wait = 1; show(about(), line('Open this permit and accept the city\'s message if it asks. Sparrow reads it as soon as it shows.', 'm'), info.lead?.no && el('div', { className: 'r' }, el('b', { textContent: info.lead.no, style: 'align-self:center;flex:1' }), btn('Copy number', e => navigator.clipboard.writeText(info.lead.no).then(() => { e.target.textContent = 'Copied'; }))), info.lead && el('div', { className: 'r' }, skip())); }
  }
  function permit() {
    let was = '', tries = 0; readPermit();
    // Permit pages fill in piece by piece. Look again whenever the text on screen changes.
    watcher = setInterval(() => { const t = location.href + document.body.innerText.length; if (t === was) { if (++tries === 4) readPermit(true); return; } was = t; tries = 0; readPermit(); }, 1200);
  }

  function city() {
    const month = /(january|february|march|april|may|june|july|august|september|october|november|december)\W*20\d\d/i, named = a => `${a.textContent} ${a.href.split('/').pop()}`;
    const links = [...document.querySelectorAll('a[href]')].filter(a => /\.pdf($|[?#])|showpublisheddocument|DocumentCenter\/View/i.test(a.href) && (month.test(named(a)) || /permit.*report|building.*report/i.test(named(a))));
    const pdfs = [...new Map(links.map(a => [a.href, a.textContent.trim().replace(/\s+/g, ' ') || decodeURIComponent(a.href.split('/').pop())]))].slice(0, 12);
    const out = line('', 'm'), told = r => { out.className = r.error ? 'bad' : 'ok'; out.textContent = r.error || `${r.city}: ${r.count} ${r.count === 1 ? 'permit' : 'permits'} read, ${r.added} new.`; };
    const which = (r, run) => { out.className = ''; out.replaceChildren('Which city is this?', el('div', { className: 'r' }, ...r.choose.map(c => btn(c, () => run(c))))); };
    const add = async c => { out.className = 'm'; out.textContent = 'Reading this page'; const r = await send('list', { body: { url: location.href, title: document.title, text: words(), tables: tables(), city: c } }); r.choose ? which(r, add) : told(r); };
    const file = async (url, c) => { out.className = 'm'; out.textContent = 'Reading that report'; const r = await send('pdf', { url, city: c }); r.choose ? which(r, x => file(url, x)) : told(r); };
    show(line(pdfs.length ? 'Pick a report to add, or add the permits listed on this page.' : 'Search for permits here. When the list shows, add it to Sparrow.', 'm'),
      pdfs.length ? el('div', { className: 'l' }, ...pdfs.map(([u, t]) => { const b = btn('', () => file(u), 'n'); b.append(el('b', { textContent: 'Add ' + t.slice(0, 70) })); return b; })) : null,
      el('div', { className: 'r' }, btn('Add permits on this page', () => add(), `b${pdfs.length ? '' : ' main'}`)), out);
  }

  async function start() {
    const asked = globalThis.sparrowAsked, tag = location.hash.match(/sparrow=([^&]+)/)?.[1]; over = false; clearInterval(watcher); globalThis.sparrowAsked = false; delete box.dataset.wait;
    if (tag) history.replaceState(history.state, '', location.pathname + location.search);
    info = await send('hello', { url: location.href, lead: tag ? decodeURIComponent(tag) : null });
    if (info.error) return tag || asked ? fail(info, () => { globalThis.sparrowAsked = asked; start(); }) : null;
    if (info.mode === 'permit') return permit();
    if (info.mode === 'lookup') { const r = await send('read', { body: { url: location.href, leadId: info.lead.id, text: words(), numbers: true } }); return r.error ? fail(r, start) : choose(r.numbers || []); }
    if (asked || (info.mode === 'city' && /permit|report|search|portal|energov|citizenserve/i.test(location.href + document.title))) return city();
  }
  globalThis.sparrowPanel = start; start();
})();
