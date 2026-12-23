// Polite fetching: identifies itself, times out, caps size, retries once, and paces calls to each site.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const last = new Map();
const UA = 'SparrowPermitScanner/1.0';
const allowLocal = () => process.env.SPARROW_ALLOW_LOCAL === '1'; // tests only

const isPrivate = ip => /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^::1?$|^f[cde]|^::ffff:/i.test(ip);

/** Portal addresses can be typed in by a person, so never let one point inside our own network. */
export async function assertPublic(url) {
  const u = new URL(url);
  if (allowLocal()) return;
  if (u.protocol !== 'https:') throw new Error('Permit site must use https');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || /\.(local|internal)$/.test(host) || (isIP(host) && isPrivate(host))) throw new Error('That address is not a public website');
  if (!isIP(host) && !process.env.HTTPS_PROXY) {
    const ips = await lookup(host, { all: true }).catch(() => { throw new Error(`Could not find ${host}`); });
    if (ips.some(i => isPrivate(i.address))) throw new Error('That address is not a public website');
  }
}

export async function get(url, { gap = 250, tries = 2, raw = false, max = 40e6, timeout = 45000, ...opt } = {}) {
  let target = String(url), init = { ...opt, headers: { 'user-agent': UA, ...opt.headers } };
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(target);
    const host = new URL(target).host, wait = (last.get(host) || 0) + gap - Date.now();
    last.set(host, Math.max(Date.now(), Date.now() + wait));
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    let res, err;
    for (let i = 0; i < tries; i++) {
      try {
        res = await fetch(target, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
        err = null;
        if (res.status !== 429 && res.status < 500) break;
      } catch (e) { err = e; res = null; }
      if (i < tries - 1) await new Promise(r => setTimeout(r, 1500));
    }
    if (!res) throw new Error(`Could not reach ${host}${err?.name === 'TimeoutError' ? ' (too slow)' : ''}`);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      opt.onCookies?.(res.headers.getSetCookie());
      target = new URL(res.headers.get('location'), target).href;
      init = { headers: { ...init.headers } }; delete init.headers['content-type'];
      if (opt.cookies) init.headers.cookie = opt.cookies();
      continue;
    }
    if (res.headers.get('cf-mitigated')) throw Object.assign(new Error(`${host} only lets people, not software, open this page`), { blocked: true });
    if (!res.ok) throw new Error(`${host} answered ${res.status}`);
    opt.onCookies?.(res.headers.getSetCookie());
    const chunks = []; let size = 0;
    for await (const c of res.body) { size += c.length; if (size > max) throw new Error(`${host} sent too much data`); chunks.push(c); }
    const all = Buffer.concat(chunks);
    return raw ? { bytes: all, url: target } : { text: all.toString('utf8'), url: target };
  }
  throw new Error('Too many redirects');
}
export async function getJson(url, opt) {
  const { text } = await get(url, opt);
  try { return JSON.parse(text); } catch { throw new Error(`${new URL(url).host} did not return data`); }
}
