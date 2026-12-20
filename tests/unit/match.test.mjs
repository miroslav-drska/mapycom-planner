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
const byNote = (note) => golden.find((e) => e.note === note);

/**
 * Is the match one the label accepts? expect items: a Google name, or { name, maxKm } when the same name
 * also belongs to other pins (KFC branches, bus stops) — then only within maxKm of the mapy.com point.
 */
const accepts = (expect, m) => !!m && Array.isArray(expect) && expect.some((x) => (typeof x === 'string'
  ? x === m.place.name : x.name === m.place.name && m.distanceKm <= x.maxKm));

/** What the background does: try each query in turn, stop when settled, take the best match. */
function resolve(entry, candidatesByQuery = entry.candidates) {
  const matches = [];
  for (const { q } of G.lookupQueries(entry.target)) {
    const m = G.matchPlace(candidatesByQuery[q] || [], entry.target);
    matches.push(m);
    if (G.settled(m, entry.target)) break;
  }
  return G.bestMatch(matches);
}

test('the unnamed watchtower near Salzburg gets no match, never a Czech "Rozhledna …" 200 km away', () => {
  const tower = byNote('Rozhledna (user bug)');
  assert.ok(tower.target.unnamed);
  assert.ok(Object.values(tower.candidates).flat().length > 0, 'fixture holds the far-away tower Google offered');
  assert.equal(resolve(tower), null);
});

test('Malá Strana St. Nicholas church wins over the better-named Old Town one 1.2 km away', () => {
  const church = byNote('Filiální kostel sv. Mikuláše');
  assert.match(resolve(church).place.name, /^St\. Nicholas Church/);
  assert.ok(resolve(church).distanceKm < 0.3);
});

test('large areas may be far from the mapy.com point: Šumava national park > 10 km', () => {
  const park = byNote('Národní park Šumava');
  const m = resolve(park);
  assert.ok(accepts(park.expect, m), m && m.place.name);
  assert.ok(m.distanceKm > 10);
});

test('Lipno reservoir is found', () => {
  const lipno = byNote('Vodní nádrž Lipno I');
  const m = resolve(lipno);
  assert.ok(accepts(lipno.expect, m), m && m.place.name);
});

// Baseline of the current matcher (Task 2). Task 3 must not do worse — raise these as it improves.
const BASELINE = { correct: 96, wrongPlace: 3 }; // measured 2026-12-20: 96/102 correct, 3 wrong-place, 3 missed

test('golden: accuracy over the labelled set never falls below the baseline', () => {
  const unlabelled = golden.filter((e) => e.expect === 'TODO').map((e) => e.note);
  assert.deepEqual(unlabelled, [], 'every golden entry is labelled');
  const labelled = golden;
  let correct = 0;
  const wrong = [], missed = [], extra = [];
  for (const e of labelled) {
    const m = resolve(e);
    if (!e.expect) { if (m) extra.push(`${e.note} → ${m.place.name}`); else correct++; continue; }
    if (!m) missed.push(e.note);
    else if (accepts(e.expect, m)) correct++;
    else wrong.push(`${e.note} → ${m.place.name} (${m.distanceKm.toFixed(2)} km)`);
  }
  const wrongPlace = wrong.length + extra.length;
  console.log(`golden: ${correct}/${labelled.length} correct, ${wrongPlace} wrong-place, ${missed.length} missed`);
  for (const w of [...wrong, ...extra]) console.log(`  wrong-place: ${w}`);
  for (const m of missed) console.log(`  missed: ${m}`);
  assert.ok(wrongPlace <= BASELINE.wrongPlace, `wrong-place ${wrongPlace} > baseline ${BASELINE.wrongPlace}`);
  assert.ok(correct >= BASELINE.correct, `correct ${correct} < baseline ${BASELINE.correct}`);
});

// todo (Task 3): the address query (zoom 19) and the kind-of-place query at the point (zoom 20) bring back
// address pins and neighbours that the current matcher accepts confidently ("Mirabellplatz 4" via
// mirabell ~ mirabellplatz, "Aviatická 1017/2" as Google's resolved answer).
test('golden: queries 3 and 4 alone never match a candidate outside expect', { todo: 'Task 3: address pins and neighbours' }, () => {
  const bad = [];
  for (const e of golden) {
    for (const { q, zoom } of G.lookupQueries(e.target)) {
      if (zoom < 19) continue; // only the address (19) and the point (20) queries
      const m = G.matchPlace(e.candidates[q] || [], e.target);
      if (m && !accepts(e.expect, m)) bad.push(`${e.note} | ${q} → ${m.place.name} (${m.how}, ${m.distanceKm.toFixed(2)} km)`);
    }
  }
  console.log(`golden: queries 3+4 alone: ${bad.length} matches outside expect`);
  assert.deepEqual(bad, []);
});

// todo (Task 3): with the city in the queries, Salzburg places share many results, and the current matcher
// treats the city word as a name word ("Hotel Sacher Salzburg" ~ "Toy Museum Salzburg" 0.4 km away).
test('golden: no place is matched to something from another place\'s Google results', { todo: 'Task 3: city words must not prove a name' }, () => {
  // Neighbours legitimately share results (Prague Castle shows up for Zlatá ulička and for "Hrad" near
  // Karlštejn), so a cross match is allowed only when Google also listed that same pin for the place itself.
  const key = (c) => `${c.name}@${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
  for (const a of golden) {
    const own = new Set(Object.values(a.candidates).flat().filter((c) => Number.isFinite(c.lat)).map(key));
    for (const b of golden) {
      if (a === b) continue;
      const m = G.matchPlace(Object.values(b.candidates).flat(), a.target);
      assert.ok(!m || own.has(key(m.place)), `${a.note} matched ${m && m.place.name} from ${b.note}'s results`);
    }
  }
});

test('golden: the same names pushed 5 km (or 55 km for areas) further away from the mapy.com point are rejected', () => {
  for (const e of golden) {
    const r = G.matchRadiusKm(e.target);
    const shift = Math.max(r >= 10 ? 0.5 : 0.05, (r + 1) / 111); // degrees of latitude ≈ 55 km / 5.5 km, beyond the radius
    // Away from the point (north stays north, south goes further south), so no far result lands on the point.
    const away = (c) => (c.lat >= e.target.lat ? shift : -shift);
    const moved = Object.fromEntries(Object.entries(e.candidates)
      .map(([q, cs]) => [q, cs.map((c) => ({ ...c, lat: c.lat + away(c) }))]));
    assert.equal(resolve(e, moved), null, e.note);
  }
});

test('matchRadiusKm: areas are wide, mountains medium, ordinary places tight, bare type names tightest', () => {
  const r = (title, type) => G.matchRadiusKm({ title, type, unnamed: title === type });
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
  const target = { title: 'Kostel sv. Jana', type: 'Kostel', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Kostel sv. Jana', lat: null, lng: null }], target), null);
  // A second, far result keeps Google's single "resolved" answer out of these name checks.
  const far = { name: 'Pošta', lat: 50.05, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Kostel sv. Petra', lat: 50.001, lng: 14 }, far], target), null, 'only "kostel sv." shared');
  assert.equal(G.matchPlace([{ name: 'Kostel svatého Jana', lat: 50.001, lng: 14 }, far], target).place.name, 'Kostel svatého Jana');
  assert.equal(G.matchPlace([], target), null);
  const long = { title: 'Prodej vstupenek Pražský hrad – Zlatá ulička', type: 'Prodej vstupenek, jízdenek', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Pražské Jezulátko', lat: 50.001, lng: 14 }, far], long), null, 'one of four words is not enough');
  assert.equal(G.matchPlace([{ name: 'Kostel sv. Jana', lat: 50, lng: 14 }], { ...target, lat: NaN }), null, 'no mapy coords → no match');
});

test('word forms match: "Kleť" ~ "Kleti", "Pražský" ~ "Pražského", but not "Mikuláše" ~ "Mikulov"', () => {
  // 110 m off and not alone: neither Google's single answer nor the lone pin on the spot, only the name decides.
  const near = (name) => [{ name, lat: 50.001, lng: 14 }, { name: 'Pošta', lat: 50.05, lng: 14 }];
  const at = (title) => ({ title, type: '', lat: 50, lng: 14 });
  assert.ok(G.matchPlace(near('Hvězdárna na Kleti'), at('Kleť')));
  assert.ok(G.matchPlace(near('Okolí Pražského hradu'), at('Pražský hrad')));
  assert.equal(G.matchPlace(near('Mikulov'), at('Mikuláše')), null);
  assert.equal(G.matchPlace(near('Farnost Hradčany'), at('Hrad Zlatá')), null);
});

test('lookupQueries: title + city first; the title alone when it already names the city', () => {
  const karlstejn = { title: 'Karlštejn Castle', local: '', type: 'Castle', city: 'Karlštejn' };
  assert.deepEqual(G.lookupQueries(karlstejn)[0], { q: 'Karlštejn Castle', zoom: 17 });
  const mirabell = { title: 'Mirabell Palace', local: 'Schloss Mirabell', type: 'Palace', city: 'Salzburg' };
  assert.deepEqual(G.lookupQueries(mirabell).slice(0, 2), [
    { q: 'Mirabell Palace, Salzburg', zoom: 17 }, { q: 'Schloss Mirabell', zoom: 17 },
  ]);
  assert.deepEqual(G.lookupQueries({ title: 'Sněžka (1603 m)', type: 'Mountain, summit' })[0], { q: 'Sněžka', zoom: 17 });
});

test('lookupQueries: street address at zoom 19, then the kind of place right at the point (zoom 20)', () => {
  const zoo = { title: 'Prague Zoo', local: 'Zoo Praha', type: 'Zoo', city: 'Prague', street: 'U trojského zámku', houseNumber: '120/3' };
  assert.deepEqual(G.lookupQueries(zoo), [
    { q: 'Prague Zoo', zoom: 17 },
    { q: 'Zoo Praha', zoom: 17 },
    { q: 'U trojského zámku 120/3, Prague', zoom: 19 },
    { q: 'Zoo', zoom: 20 },
  ]);
  const noType = G.lookupQueries({ title: 'Hotel Jalta', type: '', city: 'Prague', street: 'Václavské náměstí' });
  assert.deepEqual(noType, [{ q: 'Hotel Jalta, Prague', zoom: 17 }, { q: 'point of interest', zoom: 20 }], 'no house number → no address query');
});

test('lookupQueries: never more than 4, deduped by query text', () => {
  const t = { title: 'Zoo', local: 'Zoo', cs: 'Zoo Praha', type: 'Zoo', city: '', street: 'A', houseNumber: '1' };
  const qs = G.lookupQueries(t);
  assert.deepEqual(qs.map((x) => x.q), ['Zoo', 'A 1']);
  for (const e of golden) {
    const list = G.lookupQueries(e.target);
    assert.ok(list.length >= 1 && list.length <= 4, e.note);
    assert.equal(new Set(list.map((x) => x.q)).size, list.length, e.note);
  }
});

test('lookupQueries: an unnamed place is searched by its kind at the point; a typed search is used alone', () => {
  assert.deepEqual(G.lookupQueries({ title: 'Lookout tower', type: 'Lookout tower', unnamed: true, city: 'Salzburg' }),
    [{ q: 'Lookout tower', zoom: 20 }]);
  assert.deepEqual(G.lookupQueries({ title: 'Rozhledna', type: 'Rozhledna', city: 'Salzburg', query: ' Aussichtsturm Gaisberg ' }),
    [{ q: 'Aussichtsturm Gaisberg', zoom: 17 }]);
});

test('searchUrl: zoom defaults to 17; English stays English', () => {
  assert.equal(G.searchUrl('Zoo', 50.1, 14.4, 'en'), 'https://www.google.com/maps/search/Zoo/@50.1,14.4,17z?hl=en');
  assert.equal(G.searchUrl('point of interest', 50.1, 14.4, 'en', 20),
    'https://www.google.com/maps/search/point%20of%20interest/@50.1,14.4,20z?hl=en');
  assert.equal(G.searchUrl('Zoo', NaN, 14.4, 'en', 20), 'https://www.google.com/maps/search/Zoo?hl=en');
});

test('a typed search matches against the typed words and allows at least 5 km', () => {
  const target = { title: 'Rozhledna', type: 'Rozhledna', unnamed: true, query: 'Aussichtsturm Gaisberg', lat: 47.7574089, lng: 13.0644256 };
  const m = G.matchPlace([{ name: 'Aussichtsturm Gaisberg', lat: 47.7914, lng: 13.0897 }], target);
  assert.equal(m.place.name, 'Aussichtsturm Gaisberg');
  assert.equal(G.matchPlace([{ name: 'Aussichtsturm Kobenzl', lat: 47.84, lng: 13.1 }], target), null, '> 5 km');
});
