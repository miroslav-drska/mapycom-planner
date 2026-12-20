import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { G } from './helpers.mjs';

test('cleanName drops mapy.com annotations: brackets, symbols, extra spaces', () => {
  assert.equal(G.cleanName('Sněžka (1603 m)'), 'Sněžka');
  assert.equal(G.cleanName('Letiště Václava Havla Praha (PRG)'), 'Letiště Václava Havla Praha');
  assert.equal(G.cleanName('Praha hlavní nádraží ♿'), 'Praha hlavní nádraží');
  assert.equal(G.cleanName('  Rozhledna Kleť (Josefova věž) '), 'Rozhledna Kleť');
  assert.equal(G.cleanName('Prodej vstupenek Pražský hrad – Zlatá ulička'), 'Prodej vstupenek Pražský hrad – Zlatá ulička');
  assert.equal(G.cleanName('(1603 m)'), '(1603 m)', 'never cleans a name down to nothing');
});

// ---------- matching against real Google answers (tests/fixtures/golden.json, see tests/golden/record.mjs) ----------

const golden = JSON.parse(readFileSync(new URL('../fixtures/golden.json', import.meta.url), 'utf8'));

/** What the background does: try each query in turn, take the first accepted match. */
function resolve(entry, candidatesByQuery = entry.candidates) {
  for (const q of G.lookupQueries(entry.mapy)) {
    const m = G.matchPlace(candidatesByQuery[q] || [], entry.mapy);
    if (m) return m;
  }
  return null;
}

test('the unnamed watchtower near Salzburg gets no match, never a Czech "Rozhledna …" 200 km away', () => {
  const tower = golden.find((e) => e.mapy.name === 'Rozhledna');
  assert.ok(tower.candidates.Rozhledna.length > 0, 'fixture holds the far-away towers Google offered');
  assert.equal(resolve(tower), null);
});

test('Malá Strana St. Nicholas church wins over the better-named Old Town one 1.2 km away', () => {
  const church = golden.find((e) => e.mapy.name === 'Filiální kostel sv. Mikuláše');
  assert.match(resolve(church).place.name, /^Malostranský chrám sv\. Mikuláše/);
});

test('large areas may be far from the mapy.com point: Šumava national park 10 km', () => {
  const park = golden.find((e) => e.mapy.name === 'Národní park Šumava');
  const m = resolve(park);
  assert.equal(m.place.name, 'Národní park Šumava');
  assert.ok(m.distanceKm > 10);
});

test('the category line is a second query: Lipno reservoir found though its name finds nothing', () => {
  const lipno = golden.find((e) => e.mapy.name === 'Vodní nádrž Lipno I');
  assert.deepEqual(G.lookupQueries(lipno.mapy), ['Vodní nádrž Lipno I', 'Vodní plocha']);
  assert.equal(resolve(lipno).place.name, 'Vodní Nádrž Lipno I');
});

for (const entry of golden) {
  test(`golden: ${entry.mapy.name} → ${entry.expect ? entry.expect[0] : 'no match'}`, () => {
    const m = resolve(entry);
    if (!entry.expect) return assert.equal(m, null);
    assert.ok(m, 'expected a match');
    assert.ok(entry.expect.includes(m.place.name), `got ${m.place.name}`);
  });
}

test('golden: no place is matched to something from another place\'s Google results', () => {
  // Neighbours legitimately share results (Prague Castle shows up for Zlatá ulička and for "Hrad" near
  // Karlštejn), so a cross match is allowed only when Google also listed that same pin for the place itself.
  const key = (c) => `${c.name}@${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
  for (const a of golden) {
    const own = new Set(Object.values(a.candidates).flat().map(key));
    for (const b of golden) {
      if (a === b) continue;
      const m = G.matchPlace(Object.values(b.candidates).flat(), a.mapy);
      assert.ok(!m || own.has(key(m.place)), `${a.mapy.name} matched ${m && m.place.name} from ${b.mapy.name}'s results`);
    }
  }
});

test('golden: the same names 5 km (or 50 km for areas) away from the mapy.com point are rejected', () => {
  for (const e of golden) {
    const shift = G.matchRadiusKm(e.mapy) >= 10 ? 0.5 : 0.05; // degrees of latitude ≈ 55 km / 5.5 km
    const moved = Object.fromEntries(Object.entries(e.candidates)
      .map(([q, cs]) => [q, cs.map((c) => ({ ...c, lat: c.lat + shift }))]));
    assert.equal(resolve(e, moved), null, e.mapy.name);
  }
});

test('matchRadiusKm: areas are wide, mountains medium, ordinary places tight, bare type names tightest', () => {
  const r = (name, category) => G.matchRadiusKm({ name, category });
  assert.equal(r('Národní park Šumava', 'Národní park'), 30);
  assert.equal(r('Plešné jezero', 'Vodní plocha'), 30);
  assert.equal(r('Letiště Václava Havla Praha (PRG)', 'Mezinárodní letiště'), 30);
  assert.equal(r('Hallstatt', 'Vesnice'), 30);
  assert.equal(r('Sněžka (1603 m)', 'Hora, výškový bod'), 2);
  assert.equal(r('Hotel Jalta', 'Historická budova'), 1);
  assert.equal(r('Hotel Jalta', ''), 1);
  assert.equal(r('Rozhledna', 'Rozhledna'), 0.3);
  assert.equal(r('Aussichtsturm', 'Aussichtsturm'), 0.3);
});

test('matchPlace never accepts a candidate without coordinates or without a shared distinctive word', () => {
  const target = { name: 'Kostel sv. Jana', category: 'Kostel', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Kostel sv. Jana', lat: null, lng: null }], target), null);
  assert.equal(G.matchPlace([{ name: 'Kostel sv. Petra', lat: 50.001, lng: 14 }], target), null, 'only "kostel sv." shared');
  assert.equal(G.matchPlace([{ name: 'Kostel svatého Jana', lat: 50.001, lng: 14 }], target).place.name, 'Kostel svatého Jana');
  assert.equal(G.matchPlace([], target), null);
  const long = { name: 'Prodej vstupenek Pražský hrad – Zlatá ulička', category: 'Prodej vstupenek, jízdenek', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Pražské Jezulátko', lat: 50.001, lng: 14 }], long), null, 'one of four words is not enough');
  assert.equal(G.matchPlace([{ name: 'Kostel sv. Jana', lat: 50, lng: 14 }], { ...target, lat: NaN }), null, 'no mapy coords → no match');
});

test('word forms match: "Kleť" ~ "Kleti", "Pražský" ~ "Pražského", but not "Mikuláše" ~ "Mikulov"', () => {
  const near = (name) => [{ name, lat: 50, lng: 14 }];
  const at = (name) => ({ name, category: '', lat: 50, lng: 14 });
  assert.ok(G.matchPlace(near('Hvězdárna na Kleti'), at('Kleť')));
  assert.ok(G.matchPlace(near('Okolí Pražského hradu'), at('Pražský hrad')));
  assert.equal(G.matchPlace(near('Mikulov'), at('Mikuláše')), null);
  assert.equal(G.matchPlace(near('Farnost Hradčany'), at('Hrad Zlatá')), null);
});

test('lookupQueries: cleaned name, then the category line when it differs; a typed search is used alone', () => {
  assert.deepEqual(G.lookupQueries({ name: 'Rozhledna', category: 'Rozhledna' }), ['Rozhledna']);
  assert.deepEqual(G.lookupQueries({ name: 'Sněžka (1603 m)', category: 'Hora, výškový bod' }), ['Sněžka', 'Hora, výškový bod']);
  assert.deepEqual(G.lookupQueries({ name: 'Hotel Jalta', category: '' }), ['Hotel Jalta']);
  assert.deepEqual(G.lookupQueries({ name: 'Rozhledna', category: 'Rozhledna', query: 'Aussichtsturm Gaisberg' }), ['Aussichtsturm Gaisberg']);
});

test('a typed search matches against the typed words and allows at least 5 km', () => {
  const target = { name: 'Rozhledna', category: 'Rozhledna', query: 'Aussichtsturm', lat: 47.7574089, lng: 13.0644256 };
  const m = G.matchPlace([{ name: 'Aussichtsturm Gaisberg', lat: 47.7914, lng: 13.0897 }], target);
  assert.equal(m.place.name, 'Aussichtsturm Gaisberg');
  assert.equal(G.matchPlace([{ name: 'Aussichtsturm Kobenzl', lat: 47.84, lng: 13.1 }], target), null, '> 5 km');
});
