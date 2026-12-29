// Is a government site answering at all? Checked before the person is sent there, so nobody lands on an error page.
const AGENT = 'SparrowPermitScanner/1.0', down = new Map(), okay = new Map();
export const hostOf = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
// Permit pages can be shielded from programs even while the site behind them is broken, so the site's front page is what gets checked.
const front = u => { const m = u.match(/^(https:\/\/[^/]+\/CitizenAccess)\//i); return m ? `${m[1]}/Default.aspx` : u.split('#')[0]; };
/** Only a server error counts as down. A page that refuses programs is fine: it opens for people. */
async function failing(url) {
  try { const r = await fetch(front(url), { headers: { 'user-agent': AGENT }, redirect: 'manual', signal: AbortSignal.timeout(8000) }); r.body?.cancel().catch(() => {}); return r.status >= 500 || /\/Error\.aspx/i.test(r.headers.get('location') || ''); }
  catch { return false; } // slow, or blocked for programs: let the person try
}
export async function isDown(url, fresh) {
  const h = hostOf(url); if (!h) return false; if (!fresh && Date.now() - (okay.get(h) || 0) < 60e3) return false;
  const bad = await failing(url) && (await wait(1200), await failing(url));
  if (bad) { down.set(h, url); okay.delete(h); } else { down.delete(h); okay.set(h, Date.now()); }
  return bad;
}
/** The person's own browser got the error page. */
export const sawDown = url => { const h = hostOf(url); down.set(h, url); okay.delete(h); };
export const downHosts = () => [...down.keys()];
export const recheck = () => Promise.all([...down.values()].map(u => isDown(u, true)));
export const isErrorPage = text => text.length < 2500 && /bad gateway|gateway time-?out|service (temporarily )?unavailable|web server is (down|returning an unknown error)|error code:? 5\d\d|connection timed out/i.test(text);
/** One page failed to load. The site itself may still be fine. */
export const isFailedPage = text => text.length < 6000 && /experiencing technical difficulties|request failed with HTTP status|an error has occurred/i.test(text);
