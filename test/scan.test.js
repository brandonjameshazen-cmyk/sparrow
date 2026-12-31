// Runs the real scanner and server against stand-ins for the three kinds of permit site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
process.env.SPARROW_ALLOW_LOCAL = '1';
const { scanSource, enrich } = await import('../lib/sources.js');
const { openDb } = await import('../lib/db.js');
const { stageOf, workTags, applyActivity, scoreLead, fillPhones, learnPhones } = await import('../public/core.js');
const { searchPlaces } = await import('../lib/places.js');
const { phone, toDate } = await import('../lib/normalize.js');
const { assertPublic } = await import('../lib/net.js');

const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), us = n => { const [y, m, d] = day(n).split('-'); return `${m}/${d}/${y}`; };
const area = { lat: 30.267, lng: -97.743, radius: 40 }, since = Date.now() - 60 * 864e5;
let srv, base, seen = [];
const aca = (rows, next) => `<form><input type="hidden" name="__VIEWSTATE" value="abc&amp;1"><input name="ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate" value=""><input name="ctl00$PlaceHolderMain$generalSearchForm$txtGSEndDate" value="">
<table id="ctl00_PlaceHolderMain_dgvPermitList_gdvPermitList">${rows.map((r, i) => `<tr class="ACA_TabRow_${i % 2 ? 'Even' : 'Odd'}"><td><span id="x_ctl0${i}_lblUpdatedTime">${r[0]}</span></td><td><a id="x_ctl0${i}_hlPermitNumber" href="/CA/Cap/CapDetail.aspx?Module=Building&amp;capID1=${i}"><span id="x_ctl0${i}_lblPermitNumber1">${r[1]}</span></a></td><td><span id="x_ctl0${i}_lblType">${r[2]}</span></td><td><span id="x_ctl0${i}_lblAddress">${r[3]}</span></td><td><span id="x_ctl0${i}_lblStatus">In Review</span></td></tr>`).join('')}${next ? `<tr class="ACA_Table_Pages"><td><a href="javascript:__doPostBack('ctl00$PlaceHolderMain$dgvPermitList$gdvPermitList$ctl13$ctl12','')">Next &gt;</a></td></tr>` : ''}</table></form>`;

before(async () => {
  srv = http.createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c;
    const u = new URL(q.url, 'http://x'), j = o => r.end(JSON.stringify(o));
    if (u.pathname === '/robots.txt') return r.end('User-agent: *\nDisallow: /private/');
    if (u.pathname.startsWith('/CA/Cap/CapHome') || u.pathname.startsWith('/private/')) {
      if (q.method === 'GET') { r.setHeader('set-cookie', 'ASP.NET_SessionId=s1; path=/'); return r.end(aca([])); }
      const f = new URLSearchParams(b); seen.push([q.headers.cookie, f]);
      if (f.get('__EVENTTARGET').includes('gdvPermitList')) return r.end(aca([[us(2), 'B-3', 'Residential Addition', '9 Oak St, Austin TX 78704']]));
      return r.end(aca([[us(1), 'B-1', 'Commercial New Construction', '1 Main St, Austin TX 78701'], [us(1), 'E-2', 'Electrical Permit', '2 Main St, Austin TX 78701']], true));
    }
    if (u.pathname.startsWith('/CA/Cap/CapDetail')) return r.end('<h1>Applicant:</h1><div><span>Dana Whitlock</span><br>Cedar Ridge Builders LLC<br>PO Box 9<br>Austin, TX, 78701<br><div>Primary Phone:</div><div>512-555-0143</div><div>E-mail:<a>dana@example.com</a></div></div><h1>Project Description:</h1><div>Demolish old shop and build new office</div><h1>More Details</h1><div>Job Value($):</div><div>$1,250,000.00</div>');
    if (u.pathname === '/layer/0') return j({ geometryType: 'esriGeometryPoint', maxRecordCount: 2, fields: [['PermitNum', 'S'], ['PermitTypeDesc', 'S'], ['Description', 'S'], ['AppliedDate', 'esriFieldTypeDate'], ['IssuedDate', 'esriFieldTypeDate'], ['EstProjectCost', 'D'], ['ContractorCompanyName', 'S'], ['ContractorPhone', 'S']].map(([name, type]) => ({ name, type })) });
    if (u.pathname === '/layer/0/query') { seen.push(['gis', u.searchParams]); const o = +u.searchParams.get('resultOffset'); return j({ exceededTransferLimit: !o, features: [{ attributes: { PermitNum: 'G' + o, PermitTypeDesc: 'Pool', Description: 'New pool', AppliedDate: Date.now() - 5 * 864e5, IssuedDate: o ? Date.now() - 864e5 : null, EstProjectCost: 90000, ContractorCompanyName: 'Clearwater', ContractorPhone: '5125550123' }, geometry: { x: -97.7, y: 30.3 } }] }); }
    r.statusCode = 404; r.end();
  }).listen(0); await new Promise(r => srv.once('listening', r)); base = `http://localhost:${srv.address().port}`;
});
after(() => srv.close());

test('Accela: searches, pages, skips trade permits, reads the contact', async () => {
  const s = { id: 'a', kind: 'accela', name: 'A', base: base + '/CA', module: 'Building', lat: 30.267, lng: -97.743, state: 'TX' };
  const leads = await scanSource(s, Date.now() - 3 * 864e5, area);
  assert.deepEqual(leads.map(l => l.no).sort(), ['B-1', 'B-3']); assert.equal(leads.find(l => l.no === 'B-1').address, '1 Main St'); assert.equal(leads[0].zip.length, 5);
  assert.match(seen[0][0], /ASP.NET_SessionId=s1/); assert.equal(seen[0][1].get('__VIEWSTATE'), 'abc&1');
  const d = await enrich(leads[0], s);
  assert.deepEqual(d.contacts[0], { role: 'applicant', name: 'Dana Whitlock', company: 'Cedar Ridge Builders LLC', phone: '(512) 555-0143', email: 'dana@example.com' });
  assert.equal(d.value, 1250000); assert.match(d.desc, /Demolish old shop/);
});
test('Accela: a site that disallows bots is left alone', () => assert.rejects(scanSource({ id: 'p', kind: 'accela', base: base + '/private', lat: 30, lng: -97 }, since, area), /asks automated tools/));
test('ArcGIS: asks only for the circle, pages, maps columns', async () => {
  const l = await scanSource({ id: 'g', kind: 'arcgis', name: 'G', layer: base + '/layer/0' }, since, area);
  assert.equal(l.length, 2); assert.equal(l[0].contacts[0].phone, '(512) 555-0123'); assert.equal(l[0].value, 90000);
  assert.deepEqual(l.map(x => x.stage), ['upcoming', 'awarded']);
  assert.equal(seen.find(x => x[0] === 'gis')[1].get('distance'), '40');
});
test('Socrata: maps the columns different cities use', async () => {
  const real = globalThis.fetch, now = `${day(3)}T00:00:00.000`;
  globalThis.fetch = async u => new Response(JSON.stringify(/api\/views/.test(u) ? { columns: ['permit_', 'permit_type', 'application_start_date', 'issue_date', 'street_number', 'street_direction', 'street_name', 'work_description', 'reported_cost', 'contact_1_type', 'contact_1_name', 'latitude', 'longitude'].map(f => ({ fieldName: f, dataTypeName: /date/.test(f) ? 'calendar_date' : 'text' })) }
    : [{ permit_: '100', permit_type: 'PERMIT - WRECKING', application_start_date: now, issue_date: now, street_number: '12', street_direction: 'N', street_name: 'STATE ST', work_description: 'WRECK AND REMOVE GARAGE', reported_cost: '15000', contact_1_type: 'CONTRACTOR-WRECKING', contact_1_name: 'ACME', latitude: '30.27', longitude: '-97.74' }]));
  process.env.HTTPS_PROXY ||= 'x';
  try {
    const [l, ...rest] = await scanSource({ id: 's', kind: 'socrata', name: 'S', host: 'data.example.com', dataset: 'abcd-1234' }, since, area);
    assert.equal(rest.length, 0); assert.equal(l.address, '12 N State St'); assert.equal(l.value, 15000);
    assert.equal(l.stage, 'awarded'); assert.ok(l.tags.includes('demolition')); assert.equal(l.contacts[0].name, 'ACME');
  } finally { globalThis.fetch = real; if (process.env.HTTPS_PROXY === 'x') delete process.env.HTTPS_PROXY; }
});
test('rescans keep fetched contacts and notice awards', () => {
  const db = openDb(':memory:'), l = o => ({ id: '1', source: 's', applied: day(5), stage: 'upcoming', contacts: [], tags: [], ...o });
  assert.equal(db.saveLead(l({ contacts: [{ phone: 'x' }], detail: 'done' })), 'new');
  assert.equal(db.saveLead(l({ detail: 'pending' })), 'same');
  assert.equal(db.lead('1').contacts.length, 1); assert.equal(db.lead('1').detail, 'done');
  assert.equal(db.saveLead(l({ stage: 'awarded', issued: day(0) })), 'moved'); db.close();
});
test('stages, tags, outreach rules', () => {
  assert.equal(stageOf({ status: 'Application Complete' }), 'upcoming'); assert.equal(stageOf({ status: 'Completed', issued: day(9) }), 'closed');
  assert.equal(stageOf({ status: 'Ready to Issue' }), 'upcoming'); assert.equal(stageOf({ status: 'Expired', issued: day(9) }), 'closed'); assert.equal(stageOf({ issued: day(1) }), 'awarded');
  assert.ok(!workTags({ desc: 'additional outlets' }).includes('addition'));
  let c = applyActivity({}, { outcome: 'interested', ts: 1, followUp: day(-7) }); c = applyActivity(c, { outcome: 'noanswer', ts: 2 });
  assert.equal(c.status, 'interested'); assert.equal(c.followUp, day(-7)); assert.equal(c.lastContact, 2);
  assert.equal(applyActivity({}, { outcome: 'note', ts: 1 }).lastContact, undefined);
  const s = scoreLead({ stage: 'upcoming', applied: day(20), tags: ['demolition'], contacts: [{ phone: 'x' }], value: 2e6 }, 'dumpster'); assert.equal(s.score, 100);
});
test('places, phones, dates, private addresses', async () => {
  assert.equal(searchPlaces('78701')[0].name, 'Austin, TX 78701'); assert.equal(searchPlaces('denver, co')[0].name, 'Denver, CO');
  assert.equal(phone('1-512-555-0100 x4'), '(512) 555-0100'); assert.equal(phone('0000000000'), null);
  assert.equal(toDate('20260105'), '2026-01-05'); assert.equal(toDate('n/a'), null);
  delete process.env.SPARROW_ALLOW_LOCAL;
  for (const u of ['https://127.0.0.1/', 'https://169.254.169.254/', 'https://localhost/', 'http://example.com/', 'https://[::1]/']) await assert.rejects(assertPublic(u));
  process.env.SPARROW_ALLOW_LOCAL = '1';
});
test('server: password, path safety, logging a call', async () => {
  Object.assign(process.env, { SPARROW_PASSWORD: 'pw', SPARROW_DB: ':memory:', SPARROW_DEMO: '1', PORT: '0', HOST: '127.0.0.1' });
  const { server } = await import('../server.js'); if (!server.listening) await new Promise(r => server.once('listening', r));
  const at = `http://127.0.0.1:${server.address().port}`, H = { 'content-type': 'application/json' };
  assert.equal((await fetch(at + '/api/state')).status, 401);
  assert.equal((await fetch(at + '/api/login', { method: 'POST', headers: H, body: '{"password":"no"}' })).status, 401);
  assert.equal((await fetch(at + '/..%2fserver.js')).status, 404); assert.equal((await fetch(at + '/%2e%2e/package.json')).status, 404);
  const cookie = (await fetch(at + '/api/login', { method: 'POST', headers: H, body: '{"password":"pw"}' })).headers.get('set-cookie').split(';')[0];
  const call = async (m, p, b) => { const r = await fetch(at + '/api/' + p, { method: m, headers: { ...H, cookie }, body: b && JSON.stringify(b) }); return [r.status, await r.json()]; };
  const [, st] = await call('GET', 'state'), id = st.leads[0].id;
  const [code, r] = await call('POST', 'activity', { leadId: id, kind: 'call', outcome: 'callback', note: 'later', followUp: day(-7) });
  assert.equal(code, 200); assert.equal(r.crm.answered, true);
  assert.equal((await call('GET', 'state'))[1].crm[id].followUp, day(-7));
  assert.equal((await call('POST', 'activity', { leadId: id, outcome: 'callback', followUp: '2026-99-99' }))[0], 400);
  assert.equal((await call('PUT', 'settings', { radius: 100 }))[1].radius, 100); assert.equal((await call('PUT', 'settings', { radius: 55 }))[0], 400);
  const up = c => fetch(at + '/api/report', { method: 'POST', headers: { 'content-type': 'application/pdf', ...c }, body: MER });
  assert.equal((await up({})).status, 401); assert.equal((await (await up({ cookie })).json()).added, 1); assert.equal((await (await up({ cookie })).json()).added, 0);
  assert.equal((await call('PATCH', 'crm', { leadId: id, contact: { phone: '12' } }))[0], 400);
  server.close(); server.closeAllConnections();
});
test('one job with several permits shows once, and logged leads never vanish', async () => {
  const { groupJobs } = await import('../public/core.js');
  const l = (id, type, phone) => ({ id, no: '2026-0000' + id, type, address: '1 Main St', desc: 'Kitchen remodel', contacts: [{ name: type, phone }] });
  const g = groupJobs([l('1', 'Electrical Permit', 'a'), l('2', 'Building Permit', 'b'), l('3', 'Plumbing Permit', 'c')]);
  assert.equal(g.length, 1); assert.equal(g[0].id, '2'); assert.equal(g[0].contacts.length, 3); assert.equal(g[0].related.length, 2);
  assert.deepEqual(groupJobs([l('1', 'Electrical Permit', 'a'), l('2', 'Building Permit', 'b')], { 1: {} }).map(x => x.id), ['1']);
  assert.equal(groupJobs([l('1', 'E', 'a'), l('2', 'B', 'b')], { 1: {}, 2: {} }).length, 2);
  const p = searchPlaces('new york, ny')[0]; assert.ok(Math.abs(p.lng + 73.98) < .1, String(p.lng));
});
test('a humans-only check is respected, and a pasted page fills in the contact', async () => {
  const { makeScanner } = await import('../lib/scan.js'), { parseDetail } = await import('../lib/accela.js'), { email, toNumber } = await import('../lib/normalize.js');
  let hits = 0; const wall = http.createServer((q, r) => { if (q.url === '/robots.txt') return r.end(''); hits++; r.writeHead(403, { 'cf-mitigated': 'challenge' }); r.end(); }).listen(0); await new Promise(r => wall.once('listening', r));
  const at = `http://localhost:${wall.address().port}`, db = openDb(':memory:'), sc = makeScanner(db);
  db.putSource({ id: 'w', kind: 'accela', name: 'W', base: at });
  for (const n of ['1', '2']) db.saveLead({ id: n, source: 'w', no: n, link: at + '/Cap/CapDetail.aspx?' + n, applied: day(2), stage: 'upcoming', contacts: [], tags: [], detail: 'pending' });
  await assert.rejects(sc.enrichLead('1'), /only lets people/); await sc.enrichLead('2');
  assert.equal(hits, 1); assert.equal(db.lead('1').detail, 'manual'); assert.equal(db.lead('2').detail, 'manual');
  const l = sc.apply('1', parseDetail('Record BLD\nApplicant:\nDana Whitlock\nCedar Ridge Builders LLC\n208 555 0143\ndana@example.com\nLicensed Professional:\nSam Ortega\nBlue Oak Homes\n208-555-0144\nProject Description:\nNew shop', { phone, email, toNumber }));
  assert.equal(l.contacts.length, 2); assert.equal(l.contacts.find(c => c.role === 'applicant').phone, '(208) 555-0143'); assert.equal(l.detail, 'done');
  wall.close(); db.close();
});

// A small PDF with text at exact positions, like the city reports.
function pdf(cells) {
  const body = 'BT /F1 8 Tf ' + cells.map(([x, y, t]) => `1 0 0 1 ${x} ${y} Tm (${t.replace(/[()\\]/g, m => '\\' + m)}) Tj`).join(' ') + ' ET';
  const o = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${body.length}>>stream\n${body}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let s = '%PDF-1.4\n'; const at = o.map((x, i) => { const p = s.length; s += `${i + 1} 0 obj${x}endobj\n`; return p; }), x = s.length;
  return Buffer.from(s + `xref\n0 6\n0000000000 65535 f \n${at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
}
const { builtins, near } = await import('../lib/sources.js'), { readReport } = await import('../lib/reports.js'), { coverage } = await import('../lib/places.js');
const MER = pdf([[223, 752, 'CITY OF MERIDIAN'], [154, 728, 'BUILDING PERMITS FOR THE MONTH'], [20, 671, 'RESIDENTIAL'], [206, 671, 'New'],
  [15, 641, 'Permit # R-NEW-2026-0001'], [228, 641, 'Issued:'], [272, 641, us(9)], [375, 641, 'Valuation:'], [456, 641, '$200,500.25'], [15, 626, 'Address: 12 N TEST AVE'], [350, 626, 'Res.SQF:'], [400, 626, '1700'], [15, 610, 'Subdivision:'], [79, 610, 'SAMPLE SUB'], [15, 594, 'Owner (Private):'], [15, 578, 'Contractor:'], [78, 578, 'SAMPLE BUILDING'], [238, 578, '1 Main St'], [397, 578, 'Boise, ID 83702'], [506, 578, '2085550143'], [78, 567, 'GROUP LLC'], [15, 541, 'Project Description:'], [124, 541, 'Single family'], [124, 530, 'home'],
  [496, 525, '1 PERMITS'], [96, 522, 'New'], [209, 522, 'TOTAL VALUE: $200,500.25'], [20, 488, 'COMMERCIAL'], [206, 488, 'CO Walkthru'], [15, 458, 'Permit #'], [61, 458, 'C-CO-2026-0002'], [228, 458, 'Issued:'], [272, 458, '05/20/2026'], [15, 443, 'Project Description:'], [124, 443, 'Paperwork']]);
const NAM = pdf([[146, 749, 'CITY OF NAMPA, Department of Building Safety'], [205, 731, 'Permit Activity Type Report'], [24, 641, 'Project Type: Residential'], [24, 615, 'Tax Account:'], [545, 615, '$9,500'], [24, 603, 'Permit Number:'], [102, 603, 'RES-1-2026'], [240, 603, 'Situs:'], [312, 603, '5 E Test St Nampa, Id 83686'], [24, 591, 'Issue Date:'], [102, 591, '05/21/2026'], [240, 591, 'Project Name:'], [312, 591, 'Reroof'], [24, 578, 'Scope of Work:'], [102, 578, 'Tear off and'], [102, 566, 'reroof'], [24, 554, 'Applicant'], [246, 554, 'Pat Example'], [414, 554, 'Sample Building Group'], [24, 542, 'Owner 1'], [246, 542, 'Lee Example']]);
test('Meridian and Nampa reports are read into leads', async () => {
  const m = await readReport(MER, builtins()), [a] = m.leads;
  assert.equal(m.leads.length, 1); assert.equal(a.address, '12 N Test Ave'); assert.equal(a.value, 200500.25); assert.equal(a.sqft, 1700); assert.equal(a.desc, 'Single family home');
  assert.deepEqual([a.contacts[0].company, a.contacts[0].phone, a.stage, a.issued], ['SAMPLE BUILDING GROUP LLC', '(208) 555-0143', 'awarded', day(9)]); assert.ok(a.tags.includes('newbuild'));
  const [b] = (await readReport(NAM, builtins())).leads;
  assert.deepEqual([b.address, b.zip, b.value, b.desc], ['5 E Test St', '83686', 9500, 'Tear off and reroof'].map((x, i) => i === 3 ? 'Reroof. Tear off and reroof' : x));
  assert.deepEqual(b.contacts.map(c => c.role), ['applicant', 'owner']);
  const { fillPhones } = await import('../public/core.js'); fillPhones([a, b]);
  assert.equal(b.contacts[0].phone, '(208) 555-0143'); assert.equal(b.contacts[0].borrowed, true); assert.equal(b.contacts[1].phone, null);
  await assert.rejects(readReport(Buffer.from('hello'), builtins()), /not a PDF/);
});
test('only offices inside the circle are used, and coverage is honest', () => {
  const boise = { lat: 43.615, lng: -116.202 }, names = r => builtins().filter(s => near(s, { ...boise, radius: r })).map(s => s.city);
  assert.deepEqual(names(10), ['Boise', 'Eagle', 'Meridian', 'Garden City']); assert.deepEqual(names(40), ['Boise', 'Eagle', 'Kuna', null, null, 'Meridian', 'Nampa', 'Caldwell', 'Star', 'Middleton', 'Garden City']);
  assert.equal(near({ custom: true, lat: 45, lng: -116 }, { ...boise, radius: 40 }), false);
  const c = coverage(boise, 40, builtins()), how = n => c.find(x => x.city === n)?.how;
  assert.deepEqual(['Boise', 'Eagle', 'Kuna', 'Meridian', 'Nampa', 'Caldwell', 'Star', 'Emmett'].map(how), ['auto', 'auto', 'auto', 'report', 'auto', 'auto', 'report', 'none']);
  assert.equal(coverage(boise, 40, builtins().map(s => ({ ...s, watchError: s.watch && 'x' }))).find(x => x.city === 'Nampa').how, 'report'); // when a city stops answering, the person can still add its reports
  assert.ok(['Boise', 'Meridian', 'Nampa', 'Caldwell', 'Eagle', 'Kuna', 'Star', 'Middleton', 'Garden City'].every(n => c.find(x => x.city === n)?.plans), 'every main city has at least one automatic source');
  assert.equal(coverage(boise, 40, []).find(x => x.city === 'Star').how, 'blocked');
});
test('scans by itself once every 24 hours', async () => {
  const { makeScanner, EVERY } = await import('../lib/scan.js'); assert.equal(EVERY, 864e5);
  const db = openDb(':memory:'), sc = makeScanner(db, () => ({ place: { lat: 0, lng: 0 }, radius: 40 }));
  db.set('discovered', { spot: '0,0,40', at: Date.now() }); db.set('lastScan', { at: Date.now() - 23 * 36e5 }); sc.tick(); assert.equal(sc.status.running, false);
  const old = Date.now() - 25 * 36e5; db.set('lastScan', { at: old }); sc.tick(); await new Promise(r => setTimeout(r, 50)); assert.ok(db.get('lastScan').at > old); db.close();
});

test('Eagle and Kuna reports are read into leads', async () => {
  const { eagleRows, kunaRows, kunaFiles, feedLead } = await import('../lib/feeds.js'), src = f => builtins().find(s => s.feed === f);
  const [e] = eagleRows([
    [[26, 'Parcel #'], [87, 'Permit'], [122, 'Issue Date'], [173, 'P'], [180, 'Parcel Address'], [257, 'Lot'], [276, 'Bl'], [292, 'Subdivision'], [356, 'Living'], [387, 'B'], [396, 'Gara'], [424, 'Por'], [443, 'P'], [455, 'Contractor'], [512, 'Owner'], [560, 'Value of'], [599, 'Descri'], [630, 'Permit'], [669, 'Use Class']],
    [[26, 'R1'], [87, '269999'], [122, '12/7/2026'], [179, '12 W STATE'], [257, '1'], [291, 'SAMPLE'], [356, '2,309'], [387, '0'], [396, '900'], [424, '10'], [455, 'SAMPLE CONSTRUCTIO'], [512, 'EXAMPLE'], [560, '463,887'], [599, 'New'], [630, 'Building'], [669, 'New Home-']],
    [[179, 'ST'], [291, 'SUB NO 01'], [455, 'N'], [512, 'PAT'], [599, 'Home'], [630, 'Residentia'], [669, 'Single Family']],
    [[26, 'Total Records:'], [190, '12/15/2026']], [[43, 'Page: 1 of 1']]]).map(r => feedLead(r, src('eagle')));
  assert.deepEqual([e.address, e.value, e.sqft, e.stage, e.issued, e.desc], ['12 W State St', 463887, 2309, 'awarded', '2026-12-07', 'New home, single family, Sample']);
  assert.deepEqual(e.contacts.map(c => c.company), ['SAMPLE CONSTRUCTION', 'EXAMPLE PAT']); assert.ok(e.tags.includes('newbuild')); assert.notEqual(e.lat, src('eagle').lat);
  const head = [[43, 'Permit #'], [77, 'Permit Date'], [119, 'Applicant']], row = (no, who, kind, st) => [[59, no], [84, '11/30/2026'], [114, who], [229, 'SAMPLE SUB'], [267, 'R7'], [306, '9 E TEST ST'], [344, 'Residential'], [383, kind], [445, '1,576 R-8'], [500, kind === 'New' ? '250,000' : ''], [536, st]];
  const k = kunaRows([head, row('58940', 'MAGIC PIPES', 'Plumbing', 'OPEN'), row('58939', 'SAMPLE HOMES', 'New', 'PENDING')]).map(r => feedLead(r, src('kuna')));
  assert.equal(k.length, 1); assert.deepEqual([k[0].no, k[0].stage, k[0].value, k[0].desc, k[0].contacts[0].company], ['58939', 'upcoming', 250000, 'New home with plumbing, Sample', 'SAMPLE HOMES']);
  assert.deepEqual(kunaFiles('<a href="/DocumentCenter/View/10926/November-2026-BPR-PDF" class="x">November 2026_BPR (PDF)</a>').map(f => [f.id, new Date(f.end).toISOString().slice(0, 10)]), [['10926', '2026-11-30']]);
});

test('A name cut short in a report gets the phone and full name of the one company it matches', async () => {
  const { fillPhones } = await import('../public/core.js'), lead = (company, phone) => ({ contacts: [{ company, phone }] });
  const l = fillPhones([lead('SAMPLE CONSTRUCTION LLC', '(208) 555-0101'), lead('SAMPLE CONSTRUCTIO'), lead('EXAMPLE BUILDERS EAST', '(208) 555-0102'), lead('EXAMPLE BUILDERS WEST', '(208) 555-0103'), lead('EXAMPLE BUILDERS')]).map(x => x.contacts[0]);
  assert.deepEqual([l[1].company, l[1].phone, l[1].borrowed], ['SAMPLE CONSTRUCTION LLC', '(208) 555-0101', true]); assert.equal(l[4].phone, undefined);
});
test('A new development becomes an early lead with its city, size and place', async () => {
  const { scanSource } = await import('../lib/sources.js'), s = builtins().find(x => x.plans), real = globalThis.fetch;
  const t = Date.now() - 100 * 864e5;
  globalThis.fetch = async u => new Response(JSON.stringify(String(u).includes('/query') ? { features: [{ attributes: { projectid: 'SPP26-X', dev_name: 'Sample Ridge', agency: 'City of Caldwell', appdate: t, type: 'Preliminary Plat', status: 'Pending', resunits_total: 127, commerciallots: 0 }, geometry: { rings: [[[-116.7, 43.6], [-116.6, 43.6], [-116.6, 43.7], [-116.7, 43.7], [-116.7, 43.6]]] } }] }
    : { geometryType: 'esriGeometryPolygon', objectIdField: 'objectid', fields: ['projectid', 'type', 'dev_name', 'status', 'agency'].map(name => ({ name, type: 'esriFieldTypeString' })).concat({ name: 'appdate', type: 'esriFieldTypeDate' }) }));
  try {
    const [l] = await scanSource(s, Date.now() - 5 * 864e5, { lat: 43.615, lng: -116.202, radius: 40 });
    assert.deepEqual([l.city, l.desc, l.stage, l.lat, l.lng, l.planned], ['Caldwell', 'Sample Ridge: 127 new homes planned', 'upcoming', 43.65, -116.65, true]);
    const { timing } = await import('../public/core.js'); assert.equal(timing(l).label, 'Early plans');
  } finally { globalThis.fetch = real; }
});

const { pageKey, leadForPage, readPermit, readList, govPage, linksOnPage, gridRows, rowsToLeads, reportMonth } = await import('../lib/sync.js');
const cw = () => builtins().find(s => s.report === 'caldwell');
test('Sync: a page only fills in the permit it is about', () => {
  const at = n => `https://permits.cityofboise.org/CitizenAccess/Cap/CapDetail.aspx?Module=Building&capID1=26CAP&capID2=00000&capID3=${n}&agencyCode=BOISE`;
  const leads = [{ id: 'a', no: 'BLD26-00001', link: at('00A'), contacts: [], detail: 'manual' }, { id: 'b', no: 'BLD26-00002', link: at('00B'), contacts: [], detail: 'manual' }];
  assert.equal(pageKey(at('00A') + '&x=1#y'), pageKey(at('00a')));
  assert.equal(leadForPage(leads, { url: at('00B'), text: '', hint: 'a' }).id, 'b'); // clicked a, but opened b
  assert.equal(leadForPage(leads, { url: at('00C'), text: 'Record BLD26-00009', hint: 'a' }), null);
  assert.equal(leadForPage(leads, { url: at('00C'), text: 'Record BLD26-00001:', hint: 'a' }).id, 'a');
  assert.equal(leadForPage([{ id: 'k', no: '589', address: '3656 E Fitz Roy St', link: null }], { url: 'https://portal.iworq.net/KUNA/permit/600/1', text: 'Site Address 3656 E. Fitz Roy St.', hint: 'k' }).id, 'k');
});
test('Sync: contacts are read from other permit systems', () => {
  const d = readPermit('Permit Number: 1234\nContractor: Blue Oak Homes LLC\nPhone: 208-555-0144\nEmail: office@example.com\nStatus: Issued');
  assert.deepEqual([d.contacts[0].company, d.contacts[0].phone, d.contacts[0].email], ['Blue Oak Homes LLC', '(208) 555-0144', 'office@example.com']);
});
test('Sync: permit lists from any city are read by their own headings', () => {
  const [l, ...rest] = readList({ tables: [[{ 'Permit #': 'B-100', 'Permit Type': 'New Residential', 'Issue Date': us(3), Address: '12 Main St', Contractor: 'Blue Oak Homes LLC', Valuation: '$310,000', link: 'https://staridpermit.portal.iworq.net/STARIDPERMIT/permit/600/1' }, { 'Permit #': 'E-7', 'Permit Type': 'Electrical Permit', 'Issue Date': us(3), Address: '12 Main St' }], [{ Menu: 'Home' }]] }, builtins().find(s => s.report === 'star'));
  assert.equal(rest.length, 0); assert.deepEqual([l.no, l.city, l.value, l.contacts[0].company, l.detail, l.stage], ['B-100', 'Star', 310000, 'Blue Oak Homes LLC', 'manual', 'awarded']);
  const c = readList({ text: `Permit Number RES-1-2026\nApplied Date ${us(4)}\nType Residential New\nStatus In Review\nMain Parcel 1\nAddress 5 Oak St Nampa ID 83686\nDescription New house\nPermit Number RES-2-2026\nApplied Date ${us(5)}\nType Residential Remodel\nAddress 6 Oak St Nampa ID 83686` }, builtins().find(s => s.report === 'nampa'));
  assert.deepEqual(c.map(x => [x.no, x.applied, x.stage]), [['RES-1-2026', day(4), 'upcoming'], ['RES-2-2026', day(5), 'upcoming']]);
});
test('Caldwell: the spreadsheet report is read, also when its columns are split over pages', async () => {
  const head = [[20, 740, 'Type'], [110, 740, 'Subtype'], [230, 740, 'Permit#'], [300, 740, 'Address'], [390, 740, 'Status'], [430, 740, 'Contractor'], [500, 740, 'Valuation'], [550, 740, 'Issue Date']];
  const r = await readReport(pdf([...head, [20, 725, 'Residential Building Permit'], [110, 725, 'New Construction'], [230, 725, 'BR26-000001'], [300, 725, '12 Main St'], [390, 725, 'Issued'], [430, 725, 'Blue Oak Homes'], [500, 725, '$310,000.00'], [550, 725, us(9)],
    [110, 710, 'Addition'], [230, 710, 'BR26-000002'], [300, 710, '14 Main St'], [390, 710, 'Issued'], [430, 710, 'Cedar Ridge'], [500, 710, '$40,000.00'], [550, 710, us(8)], [20, 690, 'Total Records: 2'],
    [20, 670, 'Bonding'], [230, 670, 'BND-1']]), builtins(), { city: 'Caldwell' });
  assert.deepEqual(r.leads.map(l => [l.no, l.address, l.value, l.contacts[0].company]), [['BR26-000001', '12 Main St', 310000, 'Blue Oak Homes'], ['BR26-000002', '14 Main St', 40000, 'Cedar Ridge']]);
  const L = (page, y, ...c) => Object.assign(c, { page, y });
  const rows = gridRows([L(1, 700, [20, 'Type'], [110, 'Subtype'], [230, 'Permit#']), L(1, 680, [20, 'Residential Permit'], [110, 'New Construction'], [230, 'BR26-000003']), L(2, 700, [20, 'Address'], [110, 'Contractor'], [230, 'Valuation']), L(2, 680, [20, '9 Elm St'], [110, 'Sage Homes'], [230, '$250,000'])]);
  const [s] = rowsToLeads(rows, cw(), day(5)).values(); assert.deepEqual([s.no, s.address, s.value, s.issued], ['BR26-000003', '9 Elm St', 250000, day(5)]);
  assert.equal(reportMonth('may-2026.pdf'), '2026-05-31');
  await assert.rejects(readReport(pdf(head.concat([[20, 725, 'Residential'], [230, 725, 'BR1']])), builtins()), /Which city/);
});
test('Sync: every lead goes to a government page, and a list on screen teaches the exact address', () => {
  const src = builtins(), of = c => src.find(s => s.city === c), at = l => govPage(l, src);
  assert.equal(at({ source: of('Kuna').id, no: '58908', city: 'Kuna', link: of('Kuna').home }).url, 'https://www.kunacity.id.gov/242/Building-Permit-Reports');
  // Every city goes to the page the owner picked, even when an older version saved a link to another site.
  const old = 'https://citizenportal.meridiancity.org/CitizenAccess/Cap/CapDetail.aspx?capID1=26&capID2=0&capID3=1';
  for (const [c, u] of Object.entries({ Nampa: 'https://www.cityofnampa.us/427/Permit-Reports', Star: 'https://staridpermit.portal.iworq.net/STARID/permits/600', Meridian: 'https://meridiancity.org/community-development/building/construction-reports/', Eagle: 'https://portal.iworq.net/EAGLE/permits/600', Kuna: 'https://www.kunacity.id.gov/242/Building-Permit-Reports',
    Middleton: 'https://www4.citizenserve.com/Portal/PortalController?Action=showSearchPage&ctzPagePrefix=Portal_&type=Permit&installationID=242', Caldwell: 'https://www.cityofcaldwell.org/Departments/Community-Development/Building-Safety-Division/Building-Bulletins-Reports', 'Garden City': 'https://gardencityidaho.org/departments/development-services/activity-reports/' })) {
    const s = src.find(x => x.city === c), g = at({ source: s.id, no: 'X-1', city: c, link: s.sheet ? old : s.home, detail: 'manual' }); assert.equal(s.sheet ? g.url : s.search, u, c); assert.equal(!!g.sheet, !!s.sheet);
  }
  const plan = src.find(s => s.plans); assert.match(at({ source: plan.id, no: 'H-1', city: 'Eagle', link: plan.home }).url, /iworq\.net\/EAGLE\/permits/);
  // Permits that came from the county map go to the city's own page, and never to the county.
  for (const c of ['Star', 'Middleton', 'Caldwell', 'Nampa', 'Garden City']) assert.equal(at({ source: src.find(s => s.county).id, no: 'BP1', city: c, link: 'https://www.canyoncounty.id.gov/building-department/', detail: 'manual' }).url, of(c).site);
  assert.equal(at({ source: src.find(s => s.county).id, no: 'BP1', city: 'Parma' }), null);
  const link = 'https://portal.iworq.net/KUNA/permit/600/777', l = { id: 'k', no: '58908', address: '120 W Allspice Ct' };
  assert.deepEqual(linksOnPage([[{ 'Permit #': '58908', 'Site Address': 'x', link }, { 'Permit #': '1', link }]], [l]), [[l, link]]);
  const db = openDb(':memory:'), base = { id: 'k', source: 's', no: '58908', applied: day(2), stage: 'upcoming', tags: [], contacts: [{ company: 'Kuna Homes' }], link: 'home' };
  db.saveLead(base); db.saveLead({ ...base, link, detail: 'manual' }); db.saveLead(base); assert.equal(db.lead('k').link, link); // a rescan keeps what was learned
  db.saveLead({ ...base, link, detail: 'done', contacts: [{ name: 'Dana', phone: '(208) 555-0101' }] }); db.saveLead(base); assert.equal(db.lead('k').contacts[0].name, 'Dana'); db.close();
});
test('Sync: a city site that answers with an error is not opened, and one that only refuses programs is', async () => {
  const { isDown, downHosts, isErrorPage } = await import('../lib/up.js'), real = globalThis.fetch, url = 'https://permits.cityofboise.org/CitizenAccess/Cap/CapDetail.aspx?capID1=1'; let status = 502;
  globalThis.fetch = async u => { assert.match(u, /Default\.aspx$/); return new Response('', { status, headers: status === 302 ? { location: '/CitizenAccess/Error.aspx?ErrorId=1' } : {} }); };
  try { assert.equal(await isDown(url), true); assert.deepEqual(downHosts(), ['permits.cityofboise.org']); status = 302; assert.equal(await isDown(url), true); status = 403; assert.equal(await isDown(url), false); assert.deepEqual(downHosts(), []); } finally { globalThis.fetch = real; }
  assert.ok(isErrorPage('Bad gateway Error code 502 Visit cloudflare.com for more information.')); assert.ok(!isErrorPage('Record BLD26-001 Applicant: Dana'));
});
test('Phone book: a contractor phone from one city fills the same company in another, however it is spelled', () => {
  const lead = (id, company, phone = null) => ({ id, contacts: [{ role: 'contractor', name: null, company, phone, email: null }] });
  const book = learnPhones([lead('m1', 'COREY BARTON HOMES INC', '(208) 555-0111'), lead('m2', 'TOLL BROS INC', '(208) 555-0112'), lead('m3', 'KREIZENBECK LLC DBA KREIZENBECK CONSTRUCTORS', '(208) 555-0113'), lead('m4', 'TO BE DETERMINED', '(208) 555-0114'), lead('m5', 'KB HOME IDAHO', '(208) 555-0115')]);
  const out = fillPhones([lead('a', 'CBH Homes'), lead('b', 'Toll Brothers, Inc.'), lead('c', 'Kreizenbeck Constructors'), lead('d', 'To Be Determined'), lead('e', 'KB Home'), lead('f', 'Someone Else LLC')], book).map(l => l.contacts[0].phone);
  assert.deepEqual(out, ['(208) 555-0111', '(208) 555-0112', '(208) 555-0113', null, '(208) 555-0115', null]);
});
test('Approvals: a permit that gets approved is noticed, dated, listed first and never goes back to waiting', async () => {
  const { approvedOn, byApproval, groupJobs } = await import('../public/core.js'), db = openDb(':memory:'), now = Date.now();
  const L = (id, o) => ({ id, source: 's', no: id, applied: day(40), stage: 'upcoming', status: 'In Review', tags: [], contacts: [], ...o }), ok = { stage: 'awarded', status: 'Issued' };
  db.saveLead(L('a'), now - 5 * 864e5); assert.equal(approvedOn(db.lead('a')), null);
  assert.equal(db.saveLead(L('a', ok)), 'moved'); let a = db.lead('a'); assert.deepEqual([approvedOn(a), a.approvedAfter], [day(0), day(5)]);
  assert.equal(db.saveLead(L('a', ok)), 'same'); assert.equal(approvedOn(db.lead('a')), day(0)); // the date survives later scans
  db.saveLead(L('a')); assert.equal(db.lead('a').stage, 'awarded'); // an older report read late
  db.saveLead(L('g'), now - 30 * 864e5); db.saveLead(L('g', ok)); assert.equal(approvedOn(db.lead('g')), day(30)); // a month between looks is not passed off as today
  db.saveLead(L('b')); db.saveLead(L('b', { ...ok, applied: null, issued: day(3) })); const b = db.lead('b'); assert.deepEqual([approvedOn(b), b.applied], [day(3), day(40)]);
  assert.equal(db.saveLead(L('old', ok), now, true), 'new'); assert.equal(db.lead('old').firstSeen, 1); db.close(); // found while looking back: not flagged as new
  const s = (id, score, o) => ({ id, score, ...o }), rows = [s('wait', 99, { stage: 'upcoming' }), s('late', 90, { stage: 'awarded', issued: day(50) }), s('today', 40, { stage: 'awarded', issued: day(1) }), s('best', 60, { stage: 'awarded', issued: day(4) })];
  assert.deepEqual(rows.sort((x, y) => byApproval(x, y)).map(r => r.id), ['best', 'today', 'late', 'wait']);
  const [job] = groupJobs([L('x', { no: 'BLD-10001', address: '1 Oak St', value: 9 }), L('y', { no: 'BLD-10001', address: '1 Oak St', ...ok, issued: day(2) })]); assert.deepEqual([job.stage, approvedOn(job)], ['awarded', day(2)]);
});
test('Applicants: a company number is not enough, and one applicant covers the rest of that company', async () => {
  const { applicantOf, learnPeople, fillPeople } = await import('../public/core.js'), src = builtins(), mer = src.find(s => s.city === 'Meridian');
  const L = (id, o) => ({ id, no: id, source: mer.id, city: 'Meridian', stage: 'awarded', contacts: [{ role: 'contractor', name: null, company: 'Cedar Ridge Builders LLC', phone: '(208) 555-0100' }], ...o });
  assert.equal(applicantOf(L('a')), null); assert.equal(applicantOf(L('a', { contacts: [{ role: 'applicant', name: 'Cedar Ridge Homes' }] })), null);
  const book = learnPeople([{ role: 'applicant', name: 'Dana Reed', company: null, phone: '(208) 555-0101' }], {}, 'Cedar Ridge Builders'), [x] = fillPeople([L('b')], book); assert.deepEqual([applicantOf(x).name, applicantOf(x).borrowed], ['Dana Reed', true]);
  assert.match(govPage(L('C-ADD-2026-0005'), src).url, /^https:\/\/meridiancity\.org\/.*construction-reports/);
  const t = readPermit('Permit Number: RES-1-2026\nStatus: Issued\nContacts', [[{ Type: 'Contractor', Company: 'Oak Homes', 'First Name': '', 'Last Name': '' }, { Type: 'Applicant', Company: 'Oak Homes', 'First Name': 'Lee', 'Last Name': 'Park' }]]);
  assert.deepEqual(t.contacts.map(c => [c.role, c.name, c.company]), [['contractor', null, 'Oak Homes'], ['applicant', 'Lee Park', 'Oak Homes']]);
  assert.equal(readPermit('Contact Type: Applicant\nCompany: Oak Homes\nFirst Name: Lee\nLast Name: Park\nPhone: 208-555-0199').contacts[0].name, 'Lee Park');
  const list = readList({ tables: [[{ Date: us(2), 'Record Number': 'R-NEW-2026-0100', 'Record Type': 'Residential New', Address: '5 Oak St, Meridian ID 83642', Status: 'In Review', link: 'https://citizenportal.meridiancity.org/CitizenAccess/Cap/CapDetail.aspx?capID1=26&capID2=0&capID3=1' }]] }, mer);
  assert.deepEqual(list.map(l => [l.no, l.stage, l.applied]), [['R-NEW-2026-0100', 'upcoming', day(2)]]);
});
test('Applicants: read from many page layouts, and never from a sentence about applicants', () => {
  const who = (t, tb) => { const c = readPermit(t, tb).contacts.find(c => c.role === 'applicant'); return c && [c.name, c.phone]; };
  const ok = ['Dana Reed', '(208) 555-0101'];
  for (const t of ['Applicant:\nDana Reed\nCedar Ridge LLC\n12 Oak St\nBoise, ID, 83702\nPrimary Phone:\n208-555-0101\nLicensed Professional:\nSam Hill', 'Applicant Dana Reed\nPhone 208-555-0101\nContractor Oak Homes', 'APPLICANT INFORMATION\nName: Dana Reed\nPhone: (208) 555-0101\nPROPERTY INFORMATION\nParcel 1',
    'Applicant Name\nDana Reed\nApplicant Phone\n208-555-0101', 'Applicant Name: Dana Reed\nApplicant Phone Number: 2085550101', 'Permit #: 1\nApplicant\nCedar Ridge Homes\nDana Reed\n208.555.0101\nStatus\nIssued', 'Primary Applicant - Dana Reed\n208-555-0101']) assert.deepEqual(who(t), ok, t);
  assert.equal(who('The applicant must sign here\nApplicant is responsible for all fees'), undefined);
  assert.equal(readPermit('Contractor: Diamond Heating & Cooling\nPermit #: 204674').contacts.some(c => c.name), false);
  assert.equal(leadForPage([{ id: 'a', no: 'X-1', address: '973 N Cove Colony Way' }], { url: 'https://portal.iworq.net/EAGLE/permit/600/1', text: 'Permit Address 973 North Cove Colony', hint: 'a' })?.id, 'a');
});
test('Reports: one lone column on a page, fees next to dates, and the person beside the contractor', () => {
  const L = (page, y, ...c) => Object.assign(c, { page, y });
  const rows = gridRows([L(1, 700, [50, 'Type']), L(1, 680, [50, 'Residential Permit Accessory']), L(1, 660, [50, 'Residential Permit']),
    L(2, 700, [50, 'Subtype'], [270, 'Permit#'], [350, 'Address']), L(2, 680, [50, 'Total Records: 1']), L(2, 660, [50, 'New Construction'], [270, 'BR26-000009'], [350, '9 Elm St']),
    L(3, 700, [50, 'Description']), L(3, 660, [50, 'NEW SFD']), L(4, 700, [50, 'Structure Type'], [170, 'Status'], [250, 'Contractor']), L(4, 660, [170, 'Issued'], [250, 'Sage Homes, LLC - ANNA REED RCE-2174']),
    L(5, 700, [50, '# of Units'], [119, 'Square Footage'], [215, 'Valuation'], [290, 'Total Fees'], [357, 'Issue Date']), L(5, 680, [109, '3'], [189, '9000'], [240, '999999'], [311, '55']), L(5, 660, [109, '1'], [189, '2480'], [238, '156628.23'], [311, `25403.98 ${us(4)}`])]);
  const [l] = rowsToLeads(rows, cw()).values(); assert.deepEqual([l.no, l.issued, l.value, l.sqft, l.contacts[0].company, l.contacts[0].name], ['BR26-000009', day(4), 156628.23, 2480, 'Sage Homes, LLC', 'Anna Reed']);
  assert.equal([...rowsToLeads([{ 'Permit#': 'FP26-000001', Type: 'City Fire Permit', Contractor: 'Ash Fire', 'Issue Date': us(3) }], cw()).values()].length, 0); // building permits only
});
test('Garden City: its spreadsheet is read, building permits only', async () => {
  const csv = `Permit Type: ,Permit No.,Issue Status:,Issue Date:,Description:,Project Value:,Contractor:,Address:,Parcel:\r\nResSFH,BLDFY2027-0015,Issued,${us(6)},"NEW HOME, TWO STORY","$750,000.00",OAK DESIGNS  LLC  ,445 E LOTUS LN ,R1\r\nGEP,GEPFY2027-0001,Issued,${us(6)},EROSION,$0.00,X  ,1 A ST ,R2\r\n`;
  const r = await readReport(Buffer.from(csv), builtins(), { city: 'Garden City', name: 'https://x.test/November%202026.csv' });
  assert.deepEqual(r.leads.map(l => [l.no, l.issued, l.value, l.desc, l.contacts[0].company, l.city]), [['BLDFY2027-0015', day(6), 750000, 'NEW HOME, TWO STORY', 'OAK DESIGNS LLC', 'Garden City']]);
});
test('Drawn reports: strokes are told apart by the letters around them', async () => {
  const { strokes, glyphs } = await import('../lib/outline.js'), I = '\u0001';
  assert.deepEqual([`${I}ssued`, `Ca${I}dwe${I}${I}`, `M${I}LLER`, `${I}ocated`, `A${I}${I}`, `SER${I}ES`].map(strokes), ['Issued', 'Caldwell', 'MILLER', 'located', 'All', 'SERIES']);
  const box = (x, y, w, h) => [0, x, y, 1, x + w, y, 1, x + w, y + h, 1, x, y + h, 4]; // two strokes and a dash in one drawing
  assert.equal(glyphs([...box(0, 0, .5, 3.4), ...box(1.3, 0, .5, 3.4), ...box(3, 2, 1.3, .4)]).map(g => g.c).join(''), `${I}${I}-`);
});
test('Eagle: the primary contact counts as the person who applied, in any layout', () => {
  const who = (t, tb) => { const c = readPermit(t, tb).contacts, a = c.find(x => x.role === 'applicant'); return [a?.name, a?.phone, c.some(x => /Oak Homes/.test(x.company))]; };
  const ph = '(208) 555-0101', head = 'Permit #: 269733\nPermit Address: 12 Fern Ct\n';
  for (const t of ['Contractor Name: Oak Homes LLC\nPrimary Contact: Dana Reed\nPrimary Contact Phone: 208-555-0101', 'Primary Contact\nDana Reed\n208-555-0101\nContractor\nOak Homes LLC', 'Contractor Name\nOak Homes LLC\nPrimary Contact\nName: Dana Reed\nPhone: 208-555-0101', 'Primary Contact Name\nDana Reed\nPrimary Contact Phone\n208-555-0101\nContractor Name\nOak Homes LLC', 'Primary Contact Dana Reed\nPhone 208-555-0101\nContractor: Oak Homes LLC']) assert.deepEqual(who(head + t), ['Dana Reed', ph, true], t);
  assert.equal(who(head + 'Contractor: Oak Homes LLC', [[{ 'Contractor Name': 'Oak Homes LLC', 'Primary Contact': 'Dana Reed', 'Site Address': '12 Fern Ct' }]])[0], 'Dana Reed');
  const firm = readPermit(head + 'Primary Contact\nOak Homes LLC\nPhone Number\n208-555-0101\nEagle, ID').contacts.find(c => c.role === 'applicant'); assert.deepEqual([firm.name, firm.company, firm.phone], [null, 'Oak Homes LLC', ph]);
  assert.equal(who(head + 'Applicant: Lee Park\nPrimary Contact: Dana Reed')[0], 'Lee Park');
});
test('Kuna: its report names who applied, and reading it again fills in rows synced before', async () => {
  const { feedLead } = await import('../lib/feeds.js'), s = builtins().find(x => x.city === 'Kuna'), row = people => feedLead({ no: '58001', date: us(4), type: 'Residential new construction', desc: 'New home', address: '5 E Elm St', people }, s);
  assert.deepEqual(row(['DANA REED', 'ASH PLUMBING']).contacts.map(c => [c.role, c.name, c.company]), [['applicant', 'Dana Reed', null], ['contractor', null, 'ASH PLUMBING']]);
  assert.deepEqual(row(['ASH HEATING AND AIR']).contacts.map(c => [c.role, c.name, c.company]), [['applicant', null, 'ASH HEATING AND AIR']]);
  const db = openDb(':memory:'); db.saveLead({ ...row(['x']), detail: 'done', contacts: [{ role: 'contractor', name: null, company: 'DANA REED', phone: null, email: null }] }); db.saveLead(row(['DANA REED'])); const l = db.lead(row(['x']).id); db.close();
  assert.deepEqual([l.detail, l.contacts.length, l.contacts[0].role], ['done', 1, 'applicant']);
});

test('A new city: its CSV report is read without anything written for that city', async () => {
  const site = { kind: 'report', id: 'site-emmett-id', report: 'site-emmett-id', city: 'Emmett', state: 'ID', name: 'Emmett permits', lat: 43.87, lng: -116.5, hosts: ['x.test'], custom: true };
  const csv = `Permit No.,Issue Status:,Issue Date:,Description:,Project Value:,Contractor:,Address:\r\nEM-0015,Issued,${us(6)},NEW HOME,"$750,000.00",OAK DESIGNS,445 E LOTUS LN\r\n`;
  const r = await readReport(Buffer.from(csv), [...builtins(), site], { city: 'Emmett', name: 'https://x.test/report.csv' }), [l] = r.leads || r.rows;
  assert.equal(l.no, 'EM-0015'); assert.equal(l.city, 'Emmett'); assert.equal(l.contacts[0].company, 'OAK DESIGNS');
});
