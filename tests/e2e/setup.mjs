import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Browser } from './bidi.mjs';

const root = new URL('../../', import.meta.url);
export const EXT = fileURLToPath(new URL('extension', root));
export const OUT = fileURLToPath(new URL('tests/out', root));
mkdirSync(OUT, { recursive: true });

/** Google's "reject all" consent cookie: stands in for a user who already answered the consent dialog. */
export const SOCS = 'CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiA_LyaBg';
/** mapy.com: "Prodej vstupenek Pražský hrad – Zlatá ulička" (Google calls it "Zlatá ulička"). */
export const PLACE_URL = 'https://mapy.com/cs/zakladni?source=base&id=2590670&x=14.4016&y=50.0911&z=17';
/** The extension's popup lives in this shadow root. */
export const SHADOW = "document.getElementById('gx-host')?.shadowRoot";

/** Fresh Firefox with the extension, optionally pre-consented to Google, showing the test place. */
export async function openPlace({ consent = true, url = PLACE_URL } = {}) {
  const b = new Browser();
  try {
    await b.start();
    await b.installExtension(process.env.EXT_PATH || EXT);
    if (consent) await b.setCookie('SOCS', SOCS, '.google.com');
    await b.goto(url);
    await b.waitFor("!!document.querySelector('.detail2 h1')", { timeoutMs: 40000, what: 'mapy.com place panel' });
    await b.js("[...document.querySelectorAll('button')].find(e => /Odmítnout|Reject/.test(e.textContent))?.click(); 1");
    return b;
  } catch (e) {
    await b.close(); // never leave a headless Firefox behind
    throw e;
  }
}

export const key = (b, k) => b.js(`document.dispatchEvent(new KeyboardEvent('keydown', {key: '${k}'})); 1`);
export const clickRow = (b, which) => b.js(`document.querySelector('#gx-row [data-gx=${which}]').click(); 1`);
export const inPopup = (b, expr) => b.js(`(() => { const s = ${SHADOW}; return s ? (${expr}) : null; })()`);
