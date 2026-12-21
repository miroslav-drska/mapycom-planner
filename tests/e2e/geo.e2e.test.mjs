// Live: places Google has no listing for must show "no match", never a same-named place elsewhere.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openPlace, OUT, clickRow, inPopup } from './setup.mjs';

/** Unnamed watchtower near Salzburg; mapy.com calls it just "Rozhledna" (= watchtower). Bug report 2026-12-20. */
const AUSTRIAN_TOWER = 'https://mapy.com/cs/turisticka?source=osm&id=127606554&x=13.0653015&y=47.7571263&z=17.814';

describe('geolocation: the Google place must be the mapy.com place', () => {
  let b;
  before(async () => { b = await openPlace({ url: AUSTRIAN_TOWER }); });
  after(() => b?.close());

  // Unnamed and without a website or phone on mapy.com: no Google result could be proven to be it, so
  // Google is not asked at all and the buttons are greyed out (the old fixture matched a Czech tower).
  it('the unnamed Austrian watchtower shows "no match", not a Czech watchtower', async () => {
    assert.equal(await b.js("document.querySelector('.detail2 h1').textContent.trim()"), 'Rozhledna');
    await b.waitFor("!!document.querySelector('#gx-row')", { timeoutMs: 10000 });
    const state = await b.waitFor("(s => s === 'loading' ? null : s)(document.querySelector('#gx-row').dataset.gxState)",
      { timeoutMs: 45000, what: 'row outcome' });
    await b.screenshot(join(OUT, 'geo-austrian-tower.png'));
    assert.equal(state, 'none');
    for (const which of ['photos', 'reviews']) {
      assert.equal(await b.js(`document.querySelector('#gx-row [data-gx=${which}]').disabled`), true, which);
      assert.match(await b.js(`document.querySelector('#gx-row [data-gx=${which}]').title`), /^Not on Google Maps/, which);
    }
    await clickRow(b, 'photos');
    await sleep(500);
    assert.equal(await inPopup(b, "s.querySelectorAll('.gx-grid img').length") || 0, 0, 'no photos of another place');
    const link = await b.js("document.querySelector('#gx-row [data-gx=maps]').href");
    assert.match(link, /@47\.757\d*,13\.06\d*,17z\?hl=en/, 'the link opens Google Maps at the tower, in English');
  });
});
