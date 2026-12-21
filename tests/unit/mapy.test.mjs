import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
await import('../../extension/lib/frpc.js');
await import('../../extension/lib/mapy.js');
const { FRPC, Mapy } = globalThis;
const bin = (name) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));

test('FRPC.encodeCall: the "detail" call mapy.com itself sends, byte for byte', () => {
  const bytes = FRPC.encodeCall('detail', ['osm', 12082289, { lang: ['en'], version: 2 }]);
  const expected = [0xca, 0x11, 0x02, 0x01, 0x68, 6, ...Buffer.from('detail'), 0x20, 3, ...Buffer.from('osm'),
    0x3a, 0x71, 0x5c, 0xb8, // positive int, 3 bytes LE: 12082289
    0x50, 2, 4, ...Buffer.from('lang'), 0x58, 1, 0x20, 2, ...Buffer.from('en'), 7, ...Buffer.from('version'), 0x38, 2];
  assert.deepEqual([...bytes], expected);
});

test('FRPC: values round-trip (strings with UTF-8, ints, negative ints, bools, null, arrays, structs, doubles)', () => {
  const value = { s: 'Österreich – ok', n: 0, big: 2 ** 40, neg: -300, t: true, f: false, z: null, a: [1, 'x', [2]], d: 47.75740882160422 };
  const call = FRPC.encodeCall('m', [value]);
  // A method call decodes to { method, params }.
  assert.deepEqual(FRPC.decode(call), { method: 'm', params: [value] });
});

test('FRPC.decode: a fault answer throws with its message', () => {
  const fault = [0xca, 0x11, 0x02, 0x01, 0x78, 0x38, 0x01, 0x20, 4, ...Buffer.from('nope')];
  assert.throws(() => FRPC.decode(new Uint8Array(fault)), /nope/);
});

test('Mapy.parseDetail: English title, local name, type, exact point, size and address', () => {
  const d = Mapy.parseDetail(FRPC.decode(bin('mapy-mirabell-en.frpc')));
  assert.equal(d.title, 'Mirabell Palace');
  assert.equal(d.local, 'Schloss Mirabell');
  assert.equal(d.type, 'Chateau');
  assert.ok(Math.abs(d.lat - 47.8055547) < 1e-5 && Math.abs(d.lng - 13.0416161) < 1e-5);
  assert.ok(d.sizeKm >= 0 && d.sizeKm < 0.5, `size ${d.sizeKm}`);
  assert.equal(d.street, 'Mirabellplatz');
  assert.equal(d.houseNumber, '4');
  assert.equal(d.unnamed, false);
});

test('Mapy.parseDetail: the Austrian watchtower is unnamed (its title is only its type)', () => {
  const d = Mapy.parseDetail(FRPC.decode(bin('mapy-tower-en.frpc')));
  assert.equal(d.title, 'Observation tower, lookout tower');
  assert.equal(d.unnamed, true);
  assert.equal(d.street, 'Hellbrunner Straße');
  assert.equal(d.houseNumber, '60');
});

test('Mapy.detailRequest: POSTs FastRPC to mapy.com/api/poiagg for a place id from the page URL', () => {
  const r = Mapy.detailRequest('osm', 12082289, 'en');
  assert.equal(r.url, 'https://mapy.com/api/poiagg');
  assert.equal(r.init.method, 'POST');
  assert.equal(r.init.headers['Content-Type'], 'application/x-frpc');
  assert.deepEqual(FRPC.decode(r.init.body), { method: 'detail', params: ['osm', 12082289, { lang: ['en'], version: 2 }] });
});

test('Mapy.placeRef: source and id from a mapy.com URL; none for a map view without a place', () => {
  assert.deepEqual(Mapy.placeRef('https://mapy.com/cs/turisticka?source=osm&id=127606554&x=13.06&y=47.75&z=17'), { source: 'osm', id: 127606554 });
  assert.deepEqual(Mapy.placeRef('https://mapy.com/cs/zakladni?q=x&source=firm&id=2430742&ds=2'), { source: 'firm', id: 2430742 });
  assert.equal(Mapy.placeRef('https://mapy.com/cs/zakladni?x=14&y=50&z=12'), null);
  assert.equal(Mapy.placeRef('https://mapy.com/cs/?source=osm&id=abc'), null);
});

test('Mapy.parseDetail: osm place gives websites, English city and aliases', () => {
  const d = Mapy.parseDetail(FRPC.decode(bin('mapy-mirabell-en.frpc')));
  assert.ok(d.websites.includes('https://www.salzburg.info/en/sights/top10/mirabell-palace-gardens'), d.websites);
  assert.equal(d.city, 'Salzburg');
  assert.ok(d.aliases.includes('Schloss Mirabell'), d.aliases);
  assert.ok(Array.isArray(d.phones));
});

test('Mapy.parseDetail: firm place gives phones, websites (with tracking params) and house_num', () => {
  const d = Mapy.parseDetail({ poi: { title: 'Zoo Praha', extend: {
    contact: { phone: { value: [{ countrycode: '+420', number: '296112111' }] },
      www: { value: [{ url: 'https://www.zoopraha.cz?utm_source=mapy.com' }] } },
    address: { house_num: '120/3', street: 'U trojského zámku', city: 'Prague' } } } });
  assert.deepEqual(d.phones, ['+420296112111']);
  assert.ok(d.websites[0].startsWith('https://www.zoopraha.cz'));
  assert.equal(d.houseNumber, '120/3');
  assert.equal(d.city, 'Prague');
});
