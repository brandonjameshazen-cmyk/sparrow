// Made-up permits for trying the app. 555-01xx numbers and example.com addresses reach nobody.
export function demoData(now = Date.now()) {
  const d = n => new Date(now - n * 86400000).toISOString().slice(0, 10);
  const R = [
    ['Demolish existing 2-story house and detached garage', 'Residential Demolition', 'In Review', 6, null, 38000, '1804 Alta Vista Ave', 43.6, -116.21, 'Cedar Ridge Builders', 'Dana Whitlock', 1, 1],
    ['New 24-unit apartment building with ground floor retail', 'Commercial New Construction', 'Plan Review', 22, null, 6400000, '4210 E 12th St', 43.62, -116.19, 'Northline Construction Group', 'Priya Raman', 1, 1],
    ['Complete interior remodel, remove load-bearing wall, new kitchen and 2 baths', 'Residential Remodel', 'Issued', 31, 3, 185000, '706 W Mary St', 43.593, -116.23, 'Hearthside Remodeling', 'Marco Ellis', 1, 0],
    ['Tear off and replace roof, 42 squares', 'Reroof', 'Issued', 9, 2, 27500, '9102 Balcones Dr', 43.655, -116.27, 'Summit Roofing Co', 'Jess Tran', 1, 1],
    ['New single family residence, 3,150 sq ft with attached garage', 'Residential New Construction', 'Submitted', 4, null, 612000, '2217 Riddle Rd', 43.56, -116.17, 'Blue Oak Homes', 'Sam Ortega', 1, 1],
    ['Tenant improvement: convert retail to dental office, new partitions and plumbing', 'Commercial Remodel', 'Corrections Required', 38, null, 420000, '1300 N Milwaukee Way', 43.61, -116.28, null, 'Lee Marsh', 0, 1],
    ['Concrete foundation and retaining wall for warehouse expansion', 'Commercial Addition', 'Issued', 60, 11, 1350000, '2900 E Industrial Way', 43.60, -116.39, 'Ironbark Commercial', 'Toni Adeyemi', 1, 1, 'Meridian'],
    ['In-ground pool and spa with 600 sq ft deck', 'Pool', 'In Review', 12, null, 94000, '118 Lost Creek Cove', 43.64, -116.24, 'Clearwater Pools', null, 1, 0],
    ['Garage conversion to accessory dwelling unit', 'Residential Addition', 'Submitted', 2, null, 88000, '5507 Avenue G', 43.635, -116.215, null, 'Robin Castillo', 0, 0],
    ['Demolition of vacant gas station and tank removal', 'Commercial Demolition', 'Approved to issue', 27, null, 145000, '801 N Main St', 43.545, -116.56, 'Gulf Site Services', 'Chris Boudreaux', 1, 1, 'Nampa'],
    ['New elementary school building, 82,000 sq ft', 'Commercial New Construction', 'Issued', 95, 8, 28500000, '1500 W Limmer Loop', 43.635, -116.41, 'Ridgeway Builders', 'Alex Nakamura', 1, 1, 'Meridian'],
    ['Kitchen and bath renovation with new electrical panel', 'Residential Remodel', 'Submitted', 1, null, 64000, '3412 Garden Villa Ln', 43.58, -116.25, 'Pecan Street Renovations', 'Jo Kessler', 1, 1],
    ['Second story addition over existing garage', 'Residential Addition', 'Issued', 44, 19, 210000, '1203 Willow Creek Dr', 43.69, -116.35, 'Hearthside Remodeling', 'Marco Ellis', 1, 0, 'Eagle'],
    ['Fire damage repair, replace framing, drywall and roof', 'Residential Repair', 'In Review', 15, null, 132000, '604 Brushy St', 43.49, -116.42, 'Restora Homes', 'Quinn Abbott', 1, 1, 'Kuna'],
  ];
  return R.map(([desc, type, status, a, i, value, address, lat, lng, company, name, ph, em, city = 'Boise'], n) => ({
    no: `2026-${String(104210 + n * 37)}`, type, desc, status, applied: d(a), issued: i == null ? null : d(i), value, sqft: null, use: null,
    address: address.split(',')[0], city, zip: null, lat, lng, link: null,
    contacts: company || name ? [{ role: company ? 'contractor' : 'applicant', name, company, phone: ph ? `(208) 555-01${String(10 + n)}` : null, email: em ? `office${n + 1}@example.com` : null }] : [],
  }));
}
export async function seed(db) {
  const { finish } = await import('./normalize.js');
  const now = Date.now();
  demoData(now).forEach((l, i) => db.saveLead(finish(l, { id: 'sample', name: 'Sample data' }), now - (i % 3 ? 3 : 0) * 86400000));
  db.set('seenAt', now - 86400000);
  db.set('settings', { place: { name: 'Boise, ID', lat: 43.615, lng: -116.202 }, radius: 40, service: 'dumpster' });
  db.set('lastScan', { at: now - 2 * 3600000, added: 5, moved: 1, ok: 1, tried: 1, notes: [] });
}
