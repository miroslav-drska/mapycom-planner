// Live: places Google has no listing for must show "no match", never a same-named place elsewhere.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openPlace, OUT, SHADOW, clickRow, inPopup } from './setup.mjs';

/** Unnamed watchtower near Salzburg; mapy.com calls it just "Rozhledna" (= watchtower). Bug report 2026-12-20. */
const AUSTRIAN_TOWER = 'https://mapy.com/cs/turisticka?source=osm&id=127606554&x=13.0653015&y=47.7571263&z=17.814';

const outcome = `(() => { const s = ${SHADOW}; if (!s) return null;
  const err = s.querySelector('.gx-error'); if (err) return 'error: ' + err.textContent;
  return s.querySelector('.gx-grid img') ? 'photos: ' + s.querySelector('.gx-title').textContent : null; })()`;

describe('geolocation: the Google place must be the mapy.com place', () => {
  let b;
  before(async () => { b = await openPlace({ url: AUSTRIAN_TOWER }); });
  after(() => b?.close());

  it('the unnamed Austrian watchtower shows "no match", not a Czech watchtower', async () => {
    assert.equal(await b.js("document.querySelector('.detail2 h1').textContent.trim()"), 'Rozhledna');
    await b.waitFor("!!document.querySelector('#gx-row')", { timeoutMs: 10000 });
    await clickRow(b, 'photos');
    const state = await b.waitFor(outcome, { timeoutMs: 45000, what: 'popup outcome' });
    await b.screenshot(join(OUT, 'geo-austrian-tower.png'));
    assert.match(state, /^error: Google Maps has nothing matching this place at this spot/);
    assert.match(state, /Closest Google result: .+ km away/);
    assert.equal(await inPopup(b, "s.querySelectorAll('.gx-grid img').length"), 0);
    const link = await inPopup(b, "s.querySelector('.gx-error a').href");
    assert.match(link, /@47\.757\d*,13\.064\d*,17z/, 'the link opens Google Maps at the tower, not elsewhere');
  });
});
