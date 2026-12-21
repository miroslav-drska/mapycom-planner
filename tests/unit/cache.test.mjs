import { test } from 'node:test';
import assert from 'node:assert/strict';

await import(new URL('../../extension/lib/cache.js', import.meta.url));
const C = globalThis.GCache;

const H = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const place = { name: 'Prague Zoo', fid: '0x1:0x2', photos: [], reviews: [] };

test('a whole match is kept 24 h and answered as cached', () => {
  const entry = C.entryFor({ ok: true, value: { place, partial: false, distanceKm: 0.1, how: 'name' } }, NOW);
  assert.deepEqual(entry, { t: NOW, value: { place, partial: false, distanceKm: 0.1, how: 'name' } });
  assert.deepEqual(C.answerFrom(entry, NOW + 23 * H, 'https://open'),
    { ok: true, cached: true, place, partial: false, distanceKm: 0.1, how: 'name' });
  assert.equal(C.answerFrom(entry, NOW + 24 * H, 'https://open'), null);
});

test('a partial match (slim search entry) is never kept', () => {
  assert.equal(C.entryFor({ ok: true, value: { place, partial: true } }, NOW), null);
});

test('no_match and not_found are kept 12 h and answered in the same shape as a fresh failure', () => {
  for (const error of ['no_match', 'not_found']) {
    const entry = C.entryFor({ ok: false, error, detail: 'Closest Google result: “X”, 2.0 km away.' }, NOW);
    assert.ok(entry, error);
    assert.deepEqual(C.answerFrom(entry, NOW + 11 * H, 'https://open'),
      { ok: false, error, detail: 'Closest Google result: “X”, 2.0 km away.', openUrl: 'https://open' });
    assert.equal(C.answerFrom(entry, NOW + 12 * H, 'https://open'), null, `${error} expires after 12 h`);
  }
});

test('consent, bot checks, network, parse and stale errors are never kept', () => {
  for (const error of ['consent', 'captcha', 'network', 'parse', 'stale', undefined]) {
    assert.equal(C.entryFor({ ok: false, error, detail: 'x' }, NOW), null, String(error));
  }
});

test('isFresh: per-entry TTL; nothing stored is never fresh', () => {
  assert.equal(C.isFresh(undefined, NOW), false);
  assert.equal(C.isFresh({ t: NOW, value: { place } }, NOW + 13 * H), true);
  assert.equal(C.isFresh({ t: NOW, miss: { error: 'no_match' } }, NOW + 13 * H), false);
});
