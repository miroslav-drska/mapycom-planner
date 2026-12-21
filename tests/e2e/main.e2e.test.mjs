// Live end-to-end: real mapy.com + Google Maps in a throwaway Firefox. Screenshots → tests/out/.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openPlace, OUT, SHADOW, key, clickRow, inPopup } from './setup.mjs';

describe('mapy.com place → Google photos & reviews', () => {
  let b;
  let placeName;
  before(async () => {
    b = await openPlace();
    placeName = await b.js("document.querySelector('.detail2 h1').textContent.trim()");
  });
  after(() => b?.close());

  it('injects the button row once', async () => {
    const rows = await b.waitFor("document.querySelectorAll('#gx-row').length", { timeoutMs: 10000 });
    assert.equal(rows, 1);
    await b.screenshot(join(OUT, '1-panel.png'));
  });

  let openedAt;
  it('opens the photos gallery for the matched Google place, fast', async () => {
    openedAt = Date.now();
    await clickRow(b, 'photos');
    const state = await b.waitFor(`(() => { const s = ${SHADOW}; if (!s) return null;
      const err = s.querySelector('.gx-error'); if (err) return 'error: ' + err.textContent;
      const n = s.querySelectorAll('.gx-grid img').length; return n ? 'photos:' + n : null; })()`, { timeoutMs: 45000 });
    const took = Date.now() - openedAt;
    console.log(`first photos after ${took} ms`);
    assert.match(state, /^photos:\d+/);
    assert.ok(took < 3500, `first photos took ${took} ms`);
    assert.ok(Number(state.split(':')[1]) >= 10, state);
    assert.match(await inPopup(b, "s.querySelector('.gx-title').textContent"), /Petrin|Petřín/i);
    const href = await b.js("document.querySelector('#gx-row [data-gx=maps]').href");
    assert.match(href, /query_place_id=.*hl=en/, href);
    const popupHref = await inPopup(b, "s.querySelector('.gx-link').href");
    assert.match(popupHref, /query_place_id=.*hl=en/, popupHref);
  });

  it('thumbnails actually load (not blocked by mapy.com COEP)', async () => {
    const decoded = await b.waitFor(`(n => n >= 3 ? n : 0)([...${SHADOW}.querySelectorAll('.gx-grid img')].slice(0, 5)
      .filter(i => i.complete && i.naturalWidth > 0).length)`, { timeoutMs: 20000, what: '≥3 thumbnails decoded' });
    assert.ok(decoded >= 3);
    await b.screenshot(join(OUT, '2-photos.png'));
  });

  it('lightbox shows the full-size photo and ← → move between photos', async () => {
    await inPopup(b, "s.querySelector('.gx-grid img').click()");
    const first = await b.waitFor(`${SHADOW}.querySelector('.gx-lightbox:not([hidden]) img')?.src || null`, { timeoutMs: 5000 });
    assert.match(first, /=w1600-h1200/);
    await key(b, 'ArrowRight');
    assert.notEqual(await inPopup(b, "s.querySelector('.gx-lightbox img').src"), first);
    const width = await b.waitFor(`(i => i.complete && i.naturalWidth)(${SHADOW}.querySelector('.gx-lightbox img'))`, { timeoutMs: 20000 });
    assert.ok(width > 400, `naturalWidth ${width}`);
    await sleep(1000);
    await b.screenshot(join(OUT, '3-lightbox.png'));
    await key(b, 'Escape');
  });

  const reviewCount = `${SHADOW}.querySelectorAll('.gx-review').length`;
  const firstReviewId = `${SHADOW}.querySelector('.gx-review')?.dataset.id`;

  it('reviews tab loads a full page of Google reviews, already prefetched while browsing photos', async () => {
    const idle = 9000 - (Date.now() - openedAt);
    if (idle > 0) await sleep(idle); // user spent a few seconds on the photos
    const t0 = Date.now();
    await inPopup(b, "s.querySelector('[data-tab=reviews]').click()");
    const n = await b.waitFor(`(n => n >= 10 ? n : 0)(${reviewCount})`, { timeoutMs: 30000, what: '≥10 reviews' });
    const took = Date.now() - t0;
    console.log(`reviews shown ${took} ms after switching tab`);
    assert.ok(took < 1500, `reviews took ${took} ms after switching tab`);
    assert.ok(n >= 10, `reviews ${n}`);
    await sleep(1500);
    await b.screenshot(join(OUT, '4-reviews.png'));
  });

  it('"Load more reviews" appends the next page', async () => {
    const before = await b.js(reviewCount);
    await inPopup(b, "s.querySelector('.gx-more-reviews').click()");
    const after = await b.waitFor(`(n => n > ${before} ? n : 0)(${reviewCount})`, { timeoutMs: 30000, what: 'more reviews' });
    assert.ok(after >= before + 10, `${before} → ${after}`);
  });

  it('sorting by newest reloads the list from the top', async () => {
    const before = await b.js(firstReviewId);
    await inPopup(b, "(sel => { sel.value = 'newest'; sel.dispatchEvent(new Event('change')); })(s.querySelector('.gx-sort'))");
    const after = await b.waitFor(`(id => id && id !== ${JSON.stringify(before)} ? id : null)(${firstReviewId})`, { timeoutMs: 30000, what: 'newest reviews' });
    assert.ok(after);
    assert.ok((await b.js(reviewCount)) <= 10, 'list should restart at one page');
    await b.screenshot(join(OUT, '4b-reviews-newest.png'));
  });

  it('"Load more photos" adds photos from further reviews', async () => {
    await inPopup(b, "s.querySelector('[data-tab=photos]').click()");
    const count = `${SHADOW}.querySelectorAll('.gx-grid img').length`;
    const before = await b.js(count);
    await inPopup(b, "s.querySelector('.gx-more-photos').click()");
    const after = await b.waitFor(`(n => n > ${before} ? n : 0)(${count})`, { timeoutMs: 30000, what: 'more photos' });
    assert.ok(after > before, `${before} → ${after}`);
  });

  it('Escape closes the popup', async () => {
    await key(b, 'Escape');
    assert.equal(await inPopup(b, "s.querySelector('.gx-modal').hidden"), true);
  });

  it('switching to another place keeps exactly one button row', async () => {
    let name2 = placeName;
    for (const [x, y] of [[702, 232], [560, 290], [770, 250], [480, 470]]) {
      await b.click(x, y);
      await sleep(2500);
      name2 = await b.js("document.querySelector('.detail2 h1')?.textContent.trim()");
      if (name2 && name2 !== placeName) break;
    }
    assert.notEqual(name2, placeName, 'no other place got opened by the map clicks');
    await sleep(1000);
    assert.equal(await b.js("document.querySelectorAll('#gx-row').length"), 1);
    await b.screenshot(join(OUT, '5-second-place.png'));
  });
});
