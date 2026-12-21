// Live end-to-end: a user who never answered Google's cookie consent.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { openPlace, SHADOW, SOCS, key, clickRow } from './setup.mjs';

describe('Google cookie consent not answered yet', () => {
  let b;
  before(async () => { b = await openPlace({ consent: false }); });
  after(() => b?.close());

  it('says so (instead of a network error)', async () => {
    await b.waitFor("document.querySelectorAll('#gx-row').length", { timeoutMs: 20000 });
    await clickRow(b, 'photos');
    const text = await b.waitFor(`${SHADOW}?.querySelector('.gx-error, .gx-grid img') ? (${SHADOW}.querySelector('.gx-error')?.textContent || 'photos') : null`, { timeoutMs: 45000 });
    assert.match(text, /cookie consent/);
  });

  it('retries when the popup is reopened after the user answered consent', async () => {
    await b.setCookie('SOCS', SOCS, '.google.com');
    await key(b, 'Escape');
    await clickRow(b, 'photos');
    await sleep(500);
    const result = await b.waitFor(`${SHADOW}.querySelector('.gx-grid img') ? 'photos' : (${SHADOW}.querySelector('.gx-error')?.textContent || null)`, { timeoutMs: 45000 });
    assert.equal(result, 'photos');
  });
});
