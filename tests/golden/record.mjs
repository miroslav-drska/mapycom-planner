// Records, for real mapy.com places (tests/golden/places.json), what mapy.com says about each place
// (English + Czech) and what Google Maps answers in English for each query the extension would send
// (GParse.lookupQueries: keyed by query text, searched at that query's zoom).
// Writes tests/fixtures/golden.json, keeping existing "expect" (and "why") values.
// Usage: npm run record:golden   (live; ~1.5 s per request)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

await import('../../extension/lib/frpc.js');
await import('../../extension/lib/mapy.js');
await import('../../extension/lib/gparse.js');
const { FRPC, Mapy, GParse: G } = globalThis;
const FILE = new URL('../fixtures/golden.json', import.meta.url);
const H = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0',
  'Accept-Language': 'en;q=0.8',
  Cookie: 'SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiA_LyaBg',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mapy(source, id, lang) {
  const { url, init } = Mapy.detailRequest(source, id, lang);
  const res = await fetch(url, init);
  return Mapy.parseDetail(FRPC.decode(new Uint8Array(await res.arrayBuffer())));
}

async function google(query, lat, lng, zoom) {
  const res = await fetch(G.searchUrl(query, lat, lng, 'en', zoom), { headers: H });
  const block = G.classifyBlock(res.url, res.status, '');
  if (block) throw new Error(`Google: ${block}`);
  const dataUrl = G.extractDataUrl(await res.text());
  await sleep(700);
  if (!dataUrl) return [];
  return G.parseResponse(await (await fetch(dataUrl, { headers: H })).text())
    .map(G.normalizePlace)
    .map(({ name, category, address, lat: la, lng: ln, website, phone }) => ({ name, category, address, lat: la, lng: ln, website, phone }));
}

const places = JSON.parse(readFileSync(new URL('./places.json', import.meta.url), 'utf8'));
const old = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : [];
const out = [];
for (const { source, id, note } of places) {
  const prev = old.find((o) => o.ref && o.ref.source === source && o.ref.id === id);
  const en = await mapy(source, id, 'en');
  const cs = await mapy(source, id, 'cs');
  const target = G.targetFrom(en, cs);
  const candidates = {};
  for (const { q, zoom } of G.lookupQueries(target)) {
    candidates[q] = await google(q, target.lat, target.lng, zoom);
    await sleep(700);
  }
  out.push({ ref: { source, id }, note, target, candidates, expect: prev ? prev.expect : 'TODO', ...(prev && prev.why ? { why: prev.why } : {}) });
  console.log(`${target.title} | ${target.local} | ${target.cs} | ${target.type} →`, Object.entries(candidates).map(([q, c]) => `${q}: ${c.length}`).join(', '));
  writeFileSync(FILE, JSON.stringify(out, null, 1) + '\n');
}
