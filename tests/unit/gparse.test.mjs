import { test } from 'node:test';
import assert from 'node:assert/strict';
import { G, fixture } from './helpers.mjs';

test('extractDataUrl: search page → absolute /search?tbm=map URL with decoded &amp;', () => {
  const url = G.extractDataUrl(fixture('search.html'));
  assert.ok(url.startsWith('https://www.google.com/search?tbm=map&'), url);
  assert.ok(!url.includes('&amp;'));
  assert.ok(url.includes('pb='));
});

test('extractDataUrl: place page → preview/place URL without sig', () => {
  const url = G.extractDataUrl(fixture('place-sig.html'));
  assert.ok(url.startsWith('https://www.google.com/maps/preview/place?'), url);
  assert.ok(!/[?&]sig=/.test(url), 'sig not stripped');
  assert.ok(url.includes('pb='));
});

test('extractDataUrl: unrelated html → null', () => {
  assert.equal(G.extractDataUrl('<html><body>nothing</body></html>'), null);
});

test('parseResponse + normalizePlace: search fixture → Lokál with rating & 5 reviews', () => {
  const raw = G.parseResponse(fixture('search.json.txt'));
  assert.ok(raw.length >= 1);
  const p = G.normalizePlace(raw[0]);
  assert.ok(p.name.startsWith('Lokál Dlouh'), p.name);
  assert.equal(p.rating, 4.4);
  assert.ok(p.ratingCount > 1000);
  assert.match(p.address, /Dlouhá 33/);
  assert.ok(Math.abs(p.lat - 50.0907) < 0.001 && Math.abs(p.lng - 14.4258) < 0.001, `${p.lat},${p.lng}`);
  assert.ok(p.mapsUrl.startsWith('https://www.google.com/maps/'));
  assert.match(p.mapsUrl, /query_place_id=[^&]+&hl=en$/, 'the Google Maps link opens in English');
  assert.equal(p.reviews.length, 5);
  for (const r of p.reviews) {
    assert.ok(r.author);
    assert.ok(r.rating >= 1 && r.rating <= 5);
    assert.ok(r.when);
  }
  assert.ok(p.reviews.some((r) => r.text && r.text.length > 20));
});

test('normalizePlace: castle → ≥50 unique photos, no avatars, place photos first', () => {
  const raw = G.parseResponse(fixture('place.json.txt'));
  assert.equal(raw.length, 1);
  const p = G.normalizePlace(raw[0]);
  assert.equal(p.name, 'Pražský hrad');
  assert.ok(p.photos.length >= 50, `photos ${p.photos.length}`);
  const urls = p.photos.map((x) => x.url);
  assert.equal(new Set(urls).size, urls.length, 'duplicates');
  assert.ok(urls.every((u) => !/\/a-?\//.test(u)), 'avatar leaked');
  assert.ok(urls.every((u) => !u.includes('=')), 'size suffix should be stripped');
  assert.equal(p.photos[0].source, 'place');
  assert.ok(p.photos.some((x) => x.source === 'review'));
  assert.ok(p.reviews.some((r) => r.photos.length > 0));
});

test('parseResponse: inexact query (results under d[64]) → many places, deduped', () => {
  const raw = G.parseResponse(fixture('search-multi.json.txt'));
  assert.ok(raw.length >= 10);
  const fids = raw.map((p) => p[10]);
  assert.equal(new Set(fids).size, fids.length);
  assert.equal(raw[0][11], 'Zlatá ulička');
});

test('matchPlace: mapy.com long name → Zlatá ulička, not the castle or a ticket shop', () => {
  const places = G.parseResponse(fixture('search-multi.json.txt')).map(G.normalizePlace);
  const target = { title: 'Prodej vstupenek Pražský hrad – Zlatá ulička', type: 'Prodej vstupenek, jízdenek', lat: 50.0918186, lng: 14.4037506 };
  assert.equal(G.matchPlace(places, target).place.name, 'Zlatá ulička');
});

test('detailsUrl: slim list entry → query_place_id URL; full place → null', () => {
  const slim = G.normalizePlace(G.parseResponse(fixture('search-multi.json.txt'))[0]);
  assert.equal(G.detailsUrl(slim, 'cs'),
    'https://www.google.com/maps/search/?api=1&query=Zlat%C3%A1%20uli%C4%8Dka&query_place_id=ChIJS7rJFh-VC0cR6yEQX6AGf9U&hl=cs');
  const full = G.normalizePlace(G.parseResponse(fixture('search.json.txt'))[0]);
  assert.equal(G.detailsUrl(full, 'cs'), null);
});

test('normalizePlace: photos of other places (castle p[204] "places here") are excluded', () => {
  const raw = G.parseResponse(fixture('place.json.txt'))[0];
  const foreign = new Set(JSON.stringify(raw[204]).match(/https:\/\/lh\d\.googleusercontent\.com\/[\w-]+\/[\w-]+/g) || []);
  assert.ok(foreign.size > 0, 'fixture should contain foreign photos at p[204]');
  const leaked = G.normalizePlace(raw).photos.filter((ph) => foreign.has(ph.url));
  assert.equal(leaked.length, 0);
});

test('normalizePlace: place without reviews/photos → empty arrays, no throw', () => {
  const p = new Array(180).fill(null);
  p[11] = 'Nowhere';
  const n = G.normalizePlace(p);
  assert.equal(n.name, 'Nowhere');
  assert.deepEqual(n.photos, []);
  assert.deepEqual(n.reviews, []);
  assert.equal(n.rating, null);
});

test('matchPlace: near similar name beats far exact name; the far one alone is no match', () => {
  const far = { name: 'Café Slavia', lat: 50.2, lng: 14.9 };
  const near = { name: 'Kavárna Slavia', lat: 50.0815, lng: 14.4134 };
  assert.equal(G.matchPlace([far, near], { title: 'Kavárna Slavia', lat: 50.0816, lng: 14.4135 }).place.name, 'Kavárna Slavia');
  assert.equal(G.matchPlace([far, { ...near, name: 'Slavia' }], { title: 'Café Slavia', lat: 50.0816, lng: 14.4135 }).place.name, 'Slavia');
  assert.equal(G.matchPlace([far], { title: 'Café Slavia', lat: 50.0816, lng: 14.4135 }), null);
});

test('photoUrl appends size suffix', () => {
  assert.equal(G.photoUrl('https://lh3.googleusercontent.com/p/ABC', 400, 300), 'https://lh3.googleusercontent.com/p/ABC=w400-h300-k-no');
});

test('parseMapyCoords: N/E positive, S/W negative, garbage null', () => {
  assert.deepEqual(G.parseMapyCoords('50.0918186N, 14.4037506E'), { lat: 50.0918186, lng: 14.4037506 });
  assert.deepEqual(G.parseMapyCoords('33.1S, 70.5W'), { lat: -33.1, lng: -70.5 });
  assert.equal(G.parseMapyCoords('GPS'), null);
});

test('classifyBlock: consent, captcha, 429, ok', () => {
  assert.equal(G.classifyBlock('https://consent.google.com/ml?continue=x', 200, ''), 'consent');
  assert.equal(G.classifyBlock('https://www.google.com/sorry/index?continue=x', 200, ''), 'captcha');
  assert.equal(G.classifyBlock('https://www.google.com/maps/search/x', 429, ''), 'captcha');
  assert.equal(G.classifyBlock('https://www.google.com/maps/search/x', 200, '<html>'), null);
});

test('extractDataUrl: strips sig from the search link too (with sig Google answers in a binary format)', () => {
  const html = '<link href="/search?tbm=map&amp;authuser=0&amp;hl=cs&amp;q=x&amp;pb=%211s&amp;sig=AMAbHIJabc" as="fetch">';
  assert.equal(G.extractDataUrl(html), 'https://www.google.com/search?tbm=map&authuser=0&hl=cs&q=x&pb=%211s');
});

test('normalizePlace: website and phone from the Pražský hrad place', () => {
  const p = G.normalizePlace(G.parseResponse(fixture('place.json.txt'))[0]);
  assert.equal(p.website, 'https://www.hrad.cz/');
  assert.equal(p.phone, '224372423');
});

test('hostOf strips www, path and tracking params; phoneKey keeps the last 9 digits', () => {
  assert.equal(G.hostOf('https://www.zoopraha.cz?utm_source=x'), 'zoopraha.cz');
  assert.equal(G.hostOf('nonsense'), '');
  assert.equal(G.hostOf('www.Example.com/page?utm_source=mapy.com'), 'example.com', 'mapy.com may leave out the scheme');
  assert.equal(G.phoneKey('+420 224 372 423'), G.phoneKey('224372423'));
  assert.equal(G.phoneKey('+420 224 372 423'), '224372423');
});

test('targetFrom carries websites, phones, city and aliases', () => {
  const t = G.targetFrom({ title: 'A', websites: ['https://a.cz'], phones: ['+1'], city: 'X', aliases: ['B'] }, null);
  assert.deepEqual([t.websites, t.phones, t.city, t.aliases], [['https://a.cz'], ['+1'], 'X', ['B']]);
});

test('normalizePlace: mapsUrl is in English in both forms (place id, or name + point)', () => {
  const withId = []; withId[11] = 'Prague Zoo'; withId[78] = 'ChIJabc'; withId[9] = [null, null, 50.1, 14.4];
  assert.equal(G.normalizePlace(withId).mapsUrl,
    'https://www.google.com/maps/search/?api=1&query=Prague%20Zoo&query_place_id=ChIJabc&hl=en');
  const noId = []; noId[11] = 'Prague Zoo'; noId[9] = [null, null, 50.1, 14.4];
  assert.equal(G.normalizePlace(noId).mapsUrl, 'https://www.google.com/maps/search/Prague%20Zoo/@50.1,14.4,17z?hl=en');
  const bare = []; bare[11] = 'Prague Zoo';
  assert.equal(G.normalizePlace(bare).mapsUrl, 'https://www.google.com/maps/search/Prague%20Zoo?hl=en');
});
