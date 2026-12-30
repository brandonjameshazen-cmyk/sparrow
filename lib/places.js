// Offline US ZIP/city lookup, so typing a location costs nothing and works without a key.
import { readFileSync } from 'node:fs';
import { miles } from '../public/core.js';

const zips = JSON.parse(readFileSync(new URL('../data/zips.json', import.meta.url)));
export const byZip = new Map(zips.map(z => [z[0], z]));
const cities = new Map();
for (const [, city, state, lat, lng] of zips) {
  if (/ Bank$| A F B$/.test(city)) continue; // ZIPs that belong to one building or base
  const k = `${city}, ${state}`.toLowerCase();
  const c = cities.get(k) || { name: `${city}, ${state}`, city, state, lats: [], lngs: [], n: 0 };
  c.lats.push(lat); c.lngs.push(lng); c.n++;
  cities.set(k, c);
}
// The middle value, not the average: a few ZIPs carry wrong coordinates.
const mid = a => a.sort((x, y) => x - y)[a.length >> 1];
for (const c of cities.values()) { c.lat = mid(c.lats); c.lng = mid(c.lngs); delete c.lats; delete c.lngs; }

const pub = c => ({ name: c.name, lat: +c.lat.toFixed(4), lng: +c.lng.toFixed(4) });

export function searchPlaces(q) {
  q = String(q || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (q.length < 2) return [];
  if (/^\d{3,5}$/.test(q))
    return zips.filter(z => z[0].startsWith(q)).slice(0, 8).map(z => ({ name: `${z[1]}, ${z[2]} ${z[0]}`, lat: z[3], lng: z[4] }));
  const [c, st] = q.split(/,\s*/);
  return [...cities.values()].filter(x => x.city.toLowerCase().startsWith(c) && (!st || x.state.toLowerCase().startsWith(st)))
    .sort((a, b) => (b.city.toLowerCase() === c) - (a.city.toLowerCase() === c) || b.n - a.n).slice(0, 8).map(pub);
}
export function nearestPlace(lat, lng) {
  let best, d = Infinity;
  for (const c of cities.values()) { const m = miles(lat, lng, c.lat, c.lng); if (m < d) { d = m; best = c; } }
  return best && d < 60 ? { ...pub(best), lat, lng } : null;
}
export const citiesNear = (lat, lng, r) => [...cities.values()]
  .map(c => ({ ...c, dist: miles(lat, lng, c.lat, c.lng) })).filter(c => c.dist <= r).sort((a, b) => a.dist - b.dist);
export const findCity = (city, state) => cities.get(`${city}, ${state}`.toLowerCase());

const BLOCKED = JSON.parse(readFileSync(new URL('../data/blocked.json', import.meta.url)));
/** Every city in the circle and how Sparrow can (or can't) get its permits. */
export function coverage(place, radius, sources) {
  const on = sources.filter(s => !s.off && miles(place.lat, place.lng, s.lat, s.lng) <= radius);
  return citiesNear(place.lat, place.lng, radius).map(c => {
    const mine = on.filter(s => s.city === c.city && s.state === c.state), auto = mine.find(s => s.kind !== 'report' && !s.error) || mine.find(s => s.kind !== 'report'), rep = mine.find(s => s.kind === 'report');
    const around = on.find(s => s.state === c.state && s.covers?.includes(c.city)), b = BLOCKED.find(x => x[0] === c.city && x[1] === c.state);
    const base = { name: c.name, city: c.city, dist: Math.round(c.dist), county: around ? around.county : null, plans: on.some(s => s.state === c.state && s.plans?.includes(c.city)) };
    if (auto) return { ...base, how: auto.error ? 'error' : 'auto', note: auto.error || null, count: auto.count ?? null, newest: auto.newest || null, feed: auto.feed || null, manualContact: !!auto.detailBlocked };
    if (rep?.watch && !rep.watchError) return { ...base, how: 'auto', note: null, count: rep.count ?? null, newest: rep.newest || null };
    if (rep) return { ...base, how: 'report', report: rep.report, newest: rep.newest || null, note: b?.[2] || null, ask: b?.[3] || null, often: b?.[4] || null };
    if (b) return { ...base, how: around || base.plans || !b[3] ? 'part' : 'blocked', note: b[2], ask: b[3], often: b[4] };
    return { ...base, how: around || base.plans ? 'part' : 'none' };
  });
}

// Reports give a street address and no map point. This finds the street, so the pin lands close by.
const STREETS = JSON.parse(readFileSync(new URL('../data/streets-id.json', import.meta.url))).streets;
const SHORT = { street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', lane: 'ln', court: 'ct', place: 'pl', road: 'rd', boulevard: 'blvd', circle: 'cir', parkway: 'pkwy', highway: 'hwy', terrace: 'ter', trail: 'trl', wy: 'way' };
export function locate(address, near, reach = 9) {
  const home = { lat: near.lat, lng: near.lng };
  if (near.state !== 'ID' || !address) return home;
  const t = address.toLowerCase().split(',')[0].replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(1).map(w => SHORT[w] || w).filter(w => !/^(n|s|e|w|north|south|east|west)$/.test(w));
  for (let n = t.length; n > 0; n--) {
    const p = STREETS[t.slice(0, n).join(' ')]; if (!p) continue;
    let best = null, d = reach;
    for (let i = 0; i < p.length; i += 2) { const q = [p[i] / 1e3, p[i + 1] / 1e3], m = miles(near.lat, near.lng, ...q); if (m < d) { d = m; best = q; } }
    if (best) return { lat: best[0], lng: best[1] };
  }
  return home;
}
