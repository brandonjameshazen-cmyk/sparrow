// Is a government site answering at all? Checked before the person is sent there, so nobody lands on an error page.
const AGENT = 'SparrowPermitScanner/1.0', down = new Map(), okay = new Map();
export const hostOf = u => { try { return new URL(u).host.toLowerCase(); } catch { return ''; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
/** Only a server error counts as down. A page that refuses programs is fine: it opens for people. */
async function failing(url) {
  try { const r = await fetch(url, { headers: { 'user-agent': AGENT }, redirect: 'manual', signal: AbortSignal.timeout(8000) }); r.body?.cancel().catch(() => {}); return r.status >= 500; }
  catch { return false; } // slow, or blocked for programs: let the person try
}
export async function isDown(url) {
  const h = hostOf(url); if (!h) return false; if (Date.now() - (okay.get(h) || 0) < 60e3) return false;
  const bad = await failing(url) && (await wait(1200), await failing(url));
  if (bad) { down.set(h, url); okay.delete(h); } else { down.delete(h); okay.set(h, Date.now()); }
  return bad;
}
/** The person's own browser got the error page. */
export const sawDown = url => { const h = hostOf(url); down.set(h, url); okay.delete(h); };
export const downHosts = () => [...down.keys()];
export const recheck = () => Promise.all([...down.values()].map(isDown));
export const isErrorPage = text => text.length < 2500 && /bad gateway|gateway time-?out|service (temporarily )?unavailable|web server is (down|returning an unknown error)|error code:? 5\d\d|connection timed out/i.test(text);
