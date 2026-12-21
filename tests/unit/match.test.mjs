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
  for (const { q, kind } of G.lookupQueries(entry.target)) {
    const m = G.matchPlace(candidatesByQuery[q] || [], entry.target, kind);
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

// Ratchet: the matcher must not do worse — raise these as it improves.
// Task 2 baseline: 96/102 correct, 3 wrong-place, 3 missed. Task 3 (2026-12-20): 99/102 correct, 0 wrong-place, 3 missed.
const BASELINE = { correct: 99, wrongPlace: 0 };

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

// The address query (zoom 19) and the kind-of-place query at the point (zoom 20) bring back address pins
// and neighbours ("Mirabellplatz 4" via mirabell ~ mirabellplatz, "Aviatická 1017/2" as a single answer).
test('golden: queries 3 and 4 alone never match a candidate outside expect', () => {
  const bad = [];
  for (const e of golden) {
    for (const { q, kind } of G.lookupQueries(e.target)) {
      if (kind !== 'address' && kind !== 'point') continue;
      const m = G.matchPlace(e.candidates[q] || [], e.target, kind);
      if (m && !accepts(e.expect, m)) bad.push(`${e.note} | ${q} → ${m.place.name} (${m.how}, ${m.distanceKm.toFixed(2)} km)`);
    }
  }
  console.log(`golden: queries 3+4 alone: ${bad.length} matches outside expect`);
  assert.deepEqual(bad, []);
});

// With the city in the queries, Salzburg places share many results; the city word must not count as a name
// word ("Hotel Sacher Salzburg" ~ "Toy Museum Salzburg" 0.4 km away).
test('golden: no place is matched to something from another place\'s Google results', () => {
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
  assert.deepEqual(G.lookupQueries(karlstejn)[0], { q: 'Karlštejn Castle', zoom: 17, kind: 'name' });
  const mirabell = { title: 'Mirabell Palace', local: 'Schloss Mirabell', type: 'Palace', city: 'Salzburg' };
  assert.deepEqual(G.lookupQueries(mirabell).slice(0, 2), [
    { q: 'Mirabell Palace, Salzburg', zoom: 17, kind: 'name' }, { q: 'Schloss Mirabell', zoom: 17, kind: 'name' },
  ]);
  assert.deepEqual(G.lookupQueries({ title: 'Sněžka (1603 m)', type: 'Mountain, summit' })[0], { q: 'Sněžka', zoom: 17, kind: 'name' });
});

test('lookupQueries: street address at zoom 19, then the kind of place right at the point (zoom 20)', () => {
  const zoo = { title: 'Prague Zoo', local: 'Zoo Praha', type: 'Zoo', city: 'Prague', street: 'U trojského zámku', houseNumber: '120/3' };
  assert.deepEqual(G.lookupQueries(zoo), [
    { q: 'Prague Zoo', zoom: 17, kind: 'name' },
    { q: 'Zoo Praha', zoom: 17, kind: 'name' },
    { q: 'U trojského zámku 120/3, Prague', zoom: 19, kind: 'address' },
    { q: 'Zoo', zoom: 20, kind: 'point' },
  ]);
  const noType = G.lookupQueries({ title: 'Hotel Jalta', type: '', city: 'Prague', street: 'Václavské náměstí' });
  assert.deepEqual(noType, [{ q: 'Hotel Jalta, Prague', zoom: 17, kind: 'name' }, { q: 'point of interest', zoom: 20, kind: 'point' }], 'no house number → no address query');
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
  const tower = { title: 'Lookout tower', type: 'Lookout tower', unnamed: true, city: 'Salzburg' };
  assert.deepEqual(G.lookupQueries({ ...tower, websites: ['https://gaisberg.at'] }), [{ q: 'Lookout tower', zoom: 20, kind: 'point' }]);
  assert.deepEqual(G.lookupQueries({ ...tower, phones: ['+43 662 123456'] }), [{ q: 'Lookout tower', zoom: 20, kind: 'point' }]);
  assert.deepEqual(G.lookupQueries(tower), [{ q: 'Lookout tower', zoom: 20, kind: 'point' }], 'no website or phone: still searched (see the skatepark)');
  assert.deepEqual(G.lookupQueries({ title: 'Rozhledna', type: 'Rozhledna', city: 'Salzburg', query: ' Aussichtsturm Gaisberg ' }),
    [{ q: 'Aussichtsturm Gaisberg', zoom: 17, kind: 'typed' }]);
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

// ---------- Task 3: contact evidence, aliases, query kinds ----------

// 0.001° of latitude ≈ 0.111 km. A far second result keeps Google's single "resolved" answer out of the way.
const FAR = { name: 'Pošta', category: 'Post office', lat: 50.05, lng: 14 };
const kmNorth = (km) => 50 + km / 111.2;

test('contact: a differently named candidate 0.4 km away with the same website host is the place', () => {
  const target = { title: 'Kavárna Slavia', type: 'Café', lat: 50, lng: 14, websites: ['https://www.cafeslavia.cz/?utm_source=mapy.com'] };
  const m = G.matchPlace([{ name: 'Slavia Prague', category: 'Coffee shop', lat: kmNorth(0.4), lng: 14, website: 'http://cafeslavia.cz/en/' }, FAR], target);
  assert.equal(m.how, 'contact');
  assert.equal(m.place.name, 'Slavia Prague');
  assert.ok(G.settled(m, target) === false, 'contact 0.4 km away is not close enough to stop');
  const close = G.matchPlace([{ name: 'Slavia Prague', lat: kmNorth(0.05), lng: 14, website: 'https://cafeslavia.cz/' }, FAR], target);
  assert.ok(G.settled(close, target), 'settled treats contact like name');
});

test('contact: scheme-less mapy.com websites count; contact beats a name match', () => {
  const target = { title: 'Rupertinum', type: 'Museum', lat: 50, lng: 14, websites: ['museumdermoderne.at'] };
  const m = G.matchPlace([
    { name: '220GRAD Rupertinum', category: 'Coffee shop', lat: kmNorth(0.01), lng: 14, website: 'https://www.220grad.com/' },
    { name: 'Museum der Moderne Salzburg', category: 'Museum', lat: kmNorth(0.02), lng: 14, website: 'http://www.museumdermoderne.at/' },
    FAR,
  ], target);
  assert.equal(m.how, 'contact');
  assert.equal(m.place.name, 'Museum der Moderne Salzburg');
});

test('contact: a website host on two candidates is not proof (unless the address picks one)', () => {
  const target = { title: 'Mirabell Palace', type: 'Chateau', lat: 50, lng: 14, websites: ['https://www.example-castle.at/'] };
  const a = { name: 'Alpha', lat: kmNorth(0.3), lng: 14, website: 'https://example-castle.at/a' };
  const b = { name: 'Beta', lat: kmNorth(0.5), lng: 14, website: 'https://www.example-castle.at/b' };
  assert.equal(G.matchPlace([a, b, FAR], target), null);
  const at = { ...target, street: 'Hauptstraße', houseNumber: '5' };
  const m = G.matchPlace([{ ...a, address: 'Hauptstraße 5, 5020 Salzburg' }, { ...b, address: 'Hauptstraße 5, 5020 Salzburg', website: null }, { ...b, name: 'Gamma', address: 'Nebenweg 1' }, FAR], at);
  assert.equal(m && m.how, 'contact', 'two at the address, one of them with the website');
  assert.equal(m.place.name, 'Alpha');
});

test('contact: generic hosts (facebook, instagram, wikipedia, google, booking, tripadvisor) are ignored', () => {
  for (const site of ['https://www.facebook.com/slavia', 'https://instagram.com/slavia', 'https://en.wikipedia.org/wiki/Slavia',
    'https://sites.google.com/view/slavia', 'https://www.booking.com/hotel/slavia', 'https://www.tripadvisor.com/slavia']) {
    const target = { title: 'Kavárna Slavia', type: 'Café', lat: 50, lng: 14, websites: [site] };
    assert.equal(G.matchPlace([{ name: 'Other', lat: kmNorth(0.4), lng: 14, website: site }, FAR], target), null, site);
  }
});

test('contact: a shared phone needs a shared name word or ≤ 0.2 km', () => {
  const target = { title: 'Kavárna Slavia', type: 'Café', lat: 50, lng: 14, phones: ['+420 224 218 493'] };
  const at = (km, name = 'Tourist Information') => [{ name, lat: kmNorth(km), lng: 14, phone: '420224218493' }, FAR];
  assert.equal(G.matchPlace(at(0.5), target), null, 'no name word, 0.5 km');
  assert.equal(G.matchPlace(at(0.15), target).how, 'contact', '0.15 km');
  assert.equal(G.matchPlace(at(0.5, 'Slavia Bistro'), target).how, 'contact', 'a shared name word lets the phone count at 0.5 km');
  const two = [{ name: 'A', lat: kmNorth(0.1), lng: 14, phone: '224218493' }, { name: 'B', lat: kmNorth(0.15), lng: 14, phone: '224218493' }, FAR];
  assert.equal(G.matchPlace(two, target), null, 'the same phone on two candidates (a switchboard) proves nothing');
});

test('labelsOf includes mapy.com aliases: "Giant Ferris Wheel" names the Wiener Riesenrad', () => {
  const target = { title: 'Wiener Riesenrad', type: 'Observation wheel', city: 'Vienna', lat: 50, lng: 14, aliases: ['Giant Ferris Wheel'] };
  const m = G.matchPlace([{ name: 'Viennese Giant Ferris Wheel', category: 'Ferris wheel', lat: kmNorth(0.1), lng: 14 }, FAR], target);
  assert.equal(m.how, 'name');
  const mirabell = { title: 'Mirabell Palace', type: 'Chateau', lat: 50, lng: 14, aliases: ['Schloss Mirabell'] };
  assert.equal(G.matchPlace([{ name: 'Schloss Mirabell', lat: kmNorth(0.1), lng: 14 }, FAR], mirabell).how, 'name');
});

test('city words do not name a place: "Hotel Sacher Salzburg" ≠ "Toy Museum Salzburg"', () => {
  const sacher = { title: 'Hotel Sacher Salzburg', type: 'Hotel', city: 'Salzburg', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Toy Museum Salzburg', lat: kmNorth(0.4), lng: 14 }, FAR], sacher), null);
  assert.equal(G.matchPlace([{ name: 'Salzburger Weihnachtsmuseum', lat: kmNorth(0.4), lng: 14 }, FAR], sacher), null, 'nor its adjective');
  assert.equal(G.matchPlace([{ name: 'Sacher', category: 'Hotel', lat: kmNorth(0.1), lng: 14 }, FAR], sacher).how, 'name');
  const town = { title: 'Hallstatt', type: 'Village', city: 'Hallstatt', lat: 50, lng: 14, sizeKm: 2 };
  assert.equal(G.matchPlace([{ name: 'Hallstatt', lat: kmNorth(0.05), lng: 14 }, FAR], town).how, 'name', 'a place named only by its city keeps that name');
});

test('a bare street address is never a place', () => {
  const target = { title: 'Mirabell Palace', type: 'Chateau', city: 'Salzburg', lat: 50, lng: 14, street: 'Mirabellplatz', houseNumber: '4' };
  for (const [name, category] of [['Mirabellplatz 4', 'Building'], ['Mirabellplatz 4', null], ['Aviatická 1017/2', null], ['Südtiroler Pl. 1', ''], ['22', null]]) {
    const pin = { name, category, address: 'Mirabellplatz 4, 5020 Salzburg', lat: kmNorth(0.01), lng: 14 };
    for (const kind of ['name', 'address', 'point']) assert.equal(G.matchPlace([pin], target, kind), null, `${name} (${kind})`);
  }
});

test('query kinds: Google\'s single answer counts only for a name search', () => {
  const target = { title: 'Großes Festspielhaus', type: 'Concert hall', city: 'Salzburg', lat: 50, lng: 14 };
  const one = [{ name: 'Felsenreitschule', category: 'Concert hall', lat: kmNorth(0.08), lng: 14 }];
  assert.equal(G.matchPlace(one, target, 'name').how, 'resolved');
  assert.equal(G.matchPlace(one, target, 'address'), null);
  assert.equal(G.matchPlace(one, target, 'point'), null);
});

test('query kinds: address and point results need the whole name, without compounds or street words', () => {
  const mirabell = { title: 'Mirabell', type: 'Garden', city: 'Salzburg', lat: 50, lng: 14 };
  const garden = [{ name: 'Mirabellgarten', category: 'Garden', lat: kmNorth(0.1), lng: 14 }, FAR];
  assert.equal(G.matchPlace(garden, mirabell, 'name').how, 'name', 'a name search may use compounds');
  assert.equal(G.matchPlace(garden, mirabell, 'point'), null);
  const spejle = { title: 'Špejle Jindřišská', type: 'Restaurants', city: 'Prague', lat: 50, lng: 14, street: 'Jindřišská', houseNumber: '937/16' };
  const neighbour = [{ name: 'Restaurace Tiskárna Jindřišská', category: 'Restaurant', lat: kmNorth(0.07), lng: 14 }, FAR];
  assert.equal(G.matchPlace(neighbour, spejle, 'point'), null, 'the street name is not the place\'s name');
  const mozart = { title: "Mozart's birthplace", type: 'Museum', city: 'Salzburg', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Casa Mozart', category: 'Building', lat: kmNorth(0.01), lng: 14 }, FAR], mozart, 'address'), null, 'half a name');
  assert.equal(G.matchPlace([{ name: "Mozart's Birthplace", category: 'Museum', lat: kmNorth(0.01), lng: 14 }, FAR], mozart, 'point').how, 'name');
});

test('a bigger place named after part of the name is another place: "Schloss Freisaal" ≠ "Linden in Freisaal"', () => {
  const linden = { title: 'Linden in Freisaal', type: 'Wayside shrine, alcove chapel', city: 'Salzburg', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Schloss Freisaal', category: 'Castle', lat: kmNorth(0.27), lng: 14 }, FAR], linden), null);
  const games = { title: 'Wasserspiele Hellbrunn', type: 'Other place of interest', city: 'Salzburg', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Hellbrunn Palace', category: 'Castle', lat: kmNorth(0.04), lng: 14 }], games), null, 'not even as the single answer');
  const abbey = { title: 'Nonnberg Abbey', type: 'Monastery', city: 'Salzburg', lat: 50, lng: 14 };
  assert.equal(G.matchPlace([{ name: 'Stift Nonnberg', category: 'Abbey', lat: kmNorth(0.03), lng: 14 }, FAR], abbey).how, 'name', 'same name, same kind');
});

test('recall guards: add-ons and generic words do not make another kind of place', () => {
  const at = (name, category, extra = {}) => [{ name, category, lat: kmNorth(0.02), lng: 14, ...extra }, FAR];
  const hotel = { title: 'Hotel Jalta', type: 'Hotel', city: 'Prague', lat: 50, lng: 14 };
  assert.equal(G.matchPlace(at('Jalta Hotel & Restaurant', 'Hotel'), hotel)?.place.name, 'Jalta Hotel & Restaurant');
  const paris = { title: 'Hotel Paris', type: 'Hotel', city: 'Prague', lat: 50, lng: 14 };
  assert.equal(G.matchPlace(at('Paris Hotel & Spa', 'Hotel'), paris)?.place.name, 'Paris Hotel & Spa');
  const dox = { title: 'DOX', type: 'Gallery', city: 'Prague', lat: 50, lng: 14 };
  assert.equal(G.matchPlace(at('DOX Centre for Contemporary Art', 'Art gallery'), dox)?.place.name, 'DOX Centre for Contemporary Art');
  const nm = { title: 'National Museum', local: 'Národní muzeum', type: 'Museum', city: 'Prague', lat: 50, lng: 14 };
  assert.equal(G.matchPlace(at('National Museum – Historical Building', 'Museum'), nm)?.place.name, 'National Museum – Historical Building');
  const sacher = { title: 'Hotel Sacher', type: 'Hotel', city: 'Salzburg', lat: 50, lng: 14 };
  assert.equal(G.matchPlace(at('Café Sacher', 'Cafe'), sacher), null, 'an add-on alone is still another place');
});

test('contact close by outweighs the kind words of the name', () => {
  const at = (name, category, website) => [{ name, category, website, lat: kmNorth(0.03), lng: 14 }, FAR];
  const eska = { title: 'Eska', type: 'Restaurant', city: 'Prague', lat: 50, lng: 14, websites: ['https://eska.ambi.cz'] };
  assert.equal(G.matchPlace(at('Eska Bakery Shop', 'Bakery', 'https://eska.ambi.cz/'), eska)?.how, 'contact');
  const jalta = { title: 'Hotel Jalta', type: 'Hotel', city: 'Prague', lat: 50, lng: 14, websites: ['https://hoteljalta.com'] };
  assert.equal(G.matchPlace(at('Jalta Hotel & Restaurant', 'Hotel', 'https://www.hoteljalta.com/'), jalta)?.how, 'contact');
  const fortress = { title: 'Hohensalzburg Fortress', type: 'Castle', city: 'Salzburg', lat: 50, lng: 14, websites: ['https://www.festung-hohensalzburg.at/de/'] };
  assert.equal(G.matchPlace(at('Kirche St. Georg', 'Church', 'https://www.festung-hohensalzburg.at/'), fortress), null,
    'a church inside the fortress shares its website but no name word');
});

test('a chain\'s home page found by an address or point search proves nothing far from the point', () => {
  const billa = { title: 'Billa', type: 'Supermarket', city: 'Prague', lat: 50, lng: 14, websites: ['https://www.billa.cz/'] };
  const chain = (km) => [{ name: 'Supermarket Vinohrady', category: 'Supermarket', website: 'https://www.billa.cz/', lat: kmNorth(km), lng: 14 }, FAR];
  for (const kind of ['address', 'point']) {
    assert.equal(G.matchPlace(chain(0.4), billa, kind), null, kind);
    assert.equal(G.matchPlace(chain(0.1), billa, kind)?.how, 'contact', `${kind}, 0.1 km`);
  }
  assert.equal(G.matchPlace(chain(0.4), billa, 'name')?.how, 'contact', 'a name search for the place may use the home page');
});

// "Prague Castle", "Prague Zoo", "Salzburg Cathedral": the city and the kind of place are the whole name.
// Then the whole name is needed (no words of the candidate's own), over the usual radius.
test('city + kind names match over the usual radius, beside another candidate, without contact', () => {
  const cases = [
    [{ title: 'Prague Castle', type: 'Castle', city: 'Prague', sizeKm: 0.8 }, [
      { name: 'Prague Castle', category: 'Castle', address: 'Hradčany, 119 08 Prague 1', lat: kmNorth(0.45), lng: 14 },
      { name: 'St. Vitus Cathedral', category: 'Cathedral', address: 'III. nádvoří 48/2, 119 01 Prague 1', lat: kmNorth(0.3), lng: 14 }]],
    [{ title: 'Prague Zoo', type: 'Zoo', city: 'Prague' }, [
      { name: 'Prague Zoo', category: 'Zoo', address: 'U Trojského zámku 120/3, 171 00 Prague 7', lat: kmNorth(0.4), lng: 14 },
      { name: 'Zoo Restaurant', category: 'Restaurant', address: '', lat: kmNorth(0.2), lng: 14 }]],
    [{ title: 'Salzburg Cathedral', type: 'Cathedral', city: 'Salzburg' }, [
      { name: 'Salzburg Cathedral', category: 'Cathedral', address: 'Domplatz 1a, 5020 Salzburg', lat: kmNorth(0.35), lng: 14 },
      { name: 'Dom Museum', category: 'Museum', address: 'Domplatz 1a, 5020 Salzburg', lat: kmNorth(0.3), lng: 14 }]],
  ];
  for (const [t, places] of cases) {
    const target = { lat: 50, lng: 14, websites: [], phones: [], ...t };
    const m = G.matchPlace(places, target, 'name');
    assert.equal(m?.place.name, t.title, t.title);
    assert.equal(m.how, 'name');
    for (const kind of ['address', 'point']) assert.equal(G.matchPlace(places, target, kind), null, `${t.title}: ${kind} results`);
  }
});

test('city + kind names need all their words and none of the candidate\'s own', () => {
  const museum = { title: 'Salzburg Museum', type: 'Museum', city: 'Salzburg', lat: 50, lng: 14 };
  const at = (name, category) => [{ name, category, address: 'Mozartplatz 1, 5020 Salzburg', lat: kmNorth(0.4), lng: 14 }, FAR];
  assert.equal(G.matchPlace(at('Toy Museum Salzburg', 'Museum'), museum), null, 'a word of its own: another museum');
  assert.equal(G.matchPlace(at('Salzburg Card Office', 'Tourist information center'), museum), null, 'the city alone');
  assert.equal(G.matchPlace(at('Salzburg Museum', 'Museum'), museum)?.how, 'name');
});

// ---------- unnamed places: mapy.com's name is only the kind of place ("Skatepark") ----------

// mapy.com osm:138364268 and what Google answered (2026-12-21) to "Skatepark" at the point, zoom 20.
const SKATEPARK = { title: 'Skatepark', local: '', cs: '', type: 'Skatepark', unnamed: true, lat: 47.704993051165445,
  lng: 13.611249746439796, sizeKm: 0.053, street: '', houseNumber: '', websites: [], phones: [], city: 'Bad Ischl', aliases: [] };
const SKATEPARK_GOOGLE = [
  { name: 'Skatepark Bad Ischl', category: 'Roller skating rink', address: 'Kaltenbachstraße 318, 4820 Bad Ischl, Austria', lat: 47.7050537, lng: 13.6112861 },
  { name: 'Pumptrack Bad Ischl', category: 'Athletic field', address: 'Kaltenbachstraße 25, 4820 Bad Ischl, Austria', lat: 47.7058366, lng: 13.6108153 },
  { name: 'Skatepark Bad Ischl', category: 'Hotel', address: 'Voglhuberstraße 10, 4820 Bad Ischl, Austria', lat: 47.7122587, lng: 13.6250288 },
  { name: 'Skatepark St. Wolfgang', category: 'Gym', address: '5360, Austria', lat: 47.7299982, lng: 13.4836682 },
];

test('lookupQueries: an unnamed place without website or phone is still searched by its kind at the point', () => {
  assert.deepEqual(G.lookupQueries(SKATEPARK), [{ q: 'Skatepark', zoom: 20, kind: 'point' }]);
});

test('an unnamed place matches the one pin on its point named only by its kind and city (Skatepark Bad Ischl)', () => {
  const m = G.matchPlace(SKATEPARK_GOOGLE, SKATEPARK, 'point');
  assert.equal(m?.place.name, 'Skatepark Bad Ischl');
  assert.equal(m.place.category, 'Roller skating rink');
  assert.equal(m.how, 'point');
  assert.ok(m.distanceKm < 0.05);
});

test('an unnamed place gets no match from a point pin that is farther, named otherwise, another kind or not alone', () => {
  const [skate, pump] = SKATEPARK_GOOGLE;
  const north = (p, km) => ({ ...p, lat: SKATEPARK.lat + km / 111.2, lng: SKATEPARK.lng });
  assert.equal(G.matchPlace([north(skate, 0.12), pump], SKATEPARK, 'point'), null, '120 m away');
  assert.equal(G.matchPlace([{ ...skate, name: 'Skatepark Kaltenbach' }, pump], SKATEPARK, 'point'), null, 'a word of its own');
  assert.equal(G.matchPlace([{ ...skate, name: 'Pumptrack Bad Ischl' }], SKATEPARK, 'point'), null, 'not the kind');
  assert.equal(G.matchPlace([{ ...skate, category: 'Hotel' }], SKATEPARK, 'point'), null, 'Google says another kind of place');
  assert.equal(G.matchPlace([skate, north({ ...skate, name: 'Skatepark' }, 0.08)], SKATEPARK, 'point'), null, 'two skateparks: which one?');
  assert.equal(G.matchPlace(SKATEPARK_GOOGLE, SKATEPARK, 'name'), null, 'only the point search');
  assert.equal(G.matchPlace(SKATEPARK_GOOGLE, { ...SKATEPARK, unnamed: false }, 'point'), null, 'named places keep their rules');
});
