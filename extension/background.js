/*
 * Looks a place up on Google Maps the way the Google Maps web app does, from the user's own
 * browser (real headers, real cookies). Keeps traffic low: only on demand, cached, spaced out.
 */
'use strict';

const CACHE_KEY = 'gx-cache-5'; // bumped whenever matching changes: older entries may be the wrong place
browser.storage.local.remove(['gx-cache', 'gx-cache-2', 'gx-cache-3', 'gx-cache-4']).catch(() => {});
const CACHE_MAX = 200;
const MIN_GAP_MS = 1500;
const FETCH_TIMEOUT_MS = 15000;

const inflight = new Map();
const latestKeyByTab = new Map(); // tabId → cache key of the newest lookup that tab asked for
// One click = one action: its requests go back to back (like a page load); actions are spaced out.
const action = GThrottle.createThrottle(MIN_GAP_MS);

class LookupError extends Error {
  constructor(code, detail) {
    super(detail || code);
    this.code = code;
  }
}

async function googleGet(url) {
  let res;
  try {
    res = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new LookupError('network', timedOut ? 'Google Maps did not answer in time.' : String(e.message || e));
  }
  const text = await res.text();
  const block = GParse.classifyBlock(res.url, res.status, text);
  if (block) throw new LookupError(block);
  if (!res.ok) throw new LookupError('network', `Google answered HTTP ${res.status}`);
  return text;
}

const searchUrl = GParse.searchUrl;
// Places are looked up in English on both sides: mapy.com's English name, Google Maps in English.
const MATCH_LANG = 'en';

function fetchPlace(args) { // one action: all of a lookup's requests go back to back
  return action(() => fetchPlaceNow(args), args.isStale);
}

/** Google's candidates for a search around (lat, lng); [] when it finds nothing. */
async function searchPlaces(query, lat, lng, lang, stopIfStale, zoom) {
  const html = await googleGet(searchUrl(query, lat, lng, lang, zoom));
  stopIfStale();
  const dataUrl = GParse.extractDataUrl(html);
  if (!dataUrl) throw new LookupError('parse', `No place data link in the Google Maps page (${html.length} bytes).`);
  const data = await googleGet(dataUrl);
  stopIfStale();
  let raw;
  try {
    raw = GParse.parseResponse(data);
  } catch (e) {
    throw new LookupError('parse', `Place data could not be read (${data.slice(0, 12).replace(/[^\x20-\x7e]/g, '?')}…).`);
  }
  return raw.map((p) => {
    try { return GParse.normalizePlace(p); } catch (e) { return null; }
  }).filter(Boolean);
}

/**
 * Search Google Maps (in English) with GParse.lookupQueries' staged queries — English name + city, local
 * name, street address (zoom 19), then the kind of place right at the point (zoom 20) — stopping at the
 * first settled match, and take the best candidate GParse.matchPlace accepts. Nothing accepted →
 * 'no_match': better no photos than another place's.
 */
async function fetchPlaceNow({ target, isStale }) {
  const lang = MATCH_LANG;
  const stopIfStale = () => { if (isStale()) throw new LookupError('stale'); };
  const seen = [];
  const matches = [];
  for (const { q, zoom, kind } of GParse.lookupQueries(target)) {
    const places = await searchPlaces(q, target.lat, target.lng, lang, stopIfStale, zoom);
    const match = GParse.matchPlace(places, target, kind);
    matches.push(match);
    seen.push(...places);
    if (GParse.settled(match, target)) break; // else the next query may find a closer, better match
  }
  const match = GParse.bestMatch(matches);
  if (match) {
    const { place, partial } = await withDetails(match.place, lang);
    return { place, partial, distanceKm: match.distanceKm, how: match.how };
  }
  if (!seen.length) throw new LookupError('not_found');
  const near = (p) => GParse.distanceKm(target.lat, target.lng, p.lat, p.lng);
  const nearest = seen.filter((p) => Number.isFinite(p.lat)).sort((a, b) => near(a) - near(b))[0];
  throw new LookupError('no_match', nearest
    ? `Closest Google result: “${nearest.name}”, ${near(nearest) < 10 ? near(nearest).toFixed(1) : Math.round(near(nearest))} km away.`
    : undefined);
}

/**
 * Replace a slim search-list entry with the full place (all photos + reviews) when possible.
 * partial: true means the slim entry is all we got — shown, but not cached.
 */
async function withDetails(place, lang) {
  const url = GParse.detailsUrl(place, lang);
  if (!url) return { place, partial: false };
  try {
    const html = await googleGet(url);
    const dataUrl = GParse.extractDataUrl(html);
    if (!dataUrl) return { place, partial: true };
    const raw = GParse.parseResponse(await googleGet(dataUrl));
    const match = raw.find((p) => p[10] === place.fid); // never swap in some other place
    return match ? { place: GParse.normalizePlace(match), partial: false } : { place, partial: true };
  } catch (e) {
    if (e.code === 'consent' || e.code === 'captcha' || e.code === 'stale') throw e;
    return { place, partial: true };
  }
}

async function readCache() {
  const stored = await browser.storage.local.get(CACHE_KEY);
  return stored[CACHE_KEY] || {};
}

/** entry: see GCache.entryFor (a match, or "nothing on Google Maps"). */
async function writeCache(key, entry) {
  const cache = await readCache();
  cache[key] = entry;
  const now = Date.now();
  const entries = Object.entries(cache)
    .filter(([, v]) => GCache.isFresh(v, now))
    .sort((a, b) => b[1].t - a[1].t)
    .slice(0, CACHE_MAX);
  await browser.storage.local.set({ [CACHE_KEY]: Object.fromEntries(entries) });
}

/**
 * The place as the mapy.com panel shows it, for when mapy.com's own details can't be had. Weaker than
 * mapy.com's English details (used only when that call fails): the name is in the page's language, with no
 * city, website, phone or aliases.
 */
function domTarget(msg, lat, lng) {
  const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || [];
  const kind = new Set(words(msg.category));
  const name = String(msg.name || '').trim();
  return {
    title: name, local: String(msg.local || '').trim(), cs: '', type: String(msg.category || '').trim(),
    unnamed: words(name).every((w) => kind.has(w)), lat, lng, sizeKm: 0, street: '', houseNumber: '',
  };
}

/**
 * What mapy.com itself says about the place, in English (name, local name, kind, exact point, outline,
 * address). Falls back to what the panel shows when mapy.com doesn't answer or the answer is for
 * another place (the URL can lag behind the panel).
 */
async function mapyTarget(msg, lat, lng) {
  const dom = domTarget(msg, lat, lng);
  const ref = msg.ref;
  if (!ref || !/^[a-z]+$/i.test(ref.source || '') || !Number.isSafeInteger(ref.id)) return dom;
  try {
    const { url, init } = Mapy.detailRequest(ref.source, ref.id, MATCH_LANG);
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return dom;
    const en = Mapy.parseDetail(FRPC.decode(new Uint8Array(await res.arrayBuffer())));
    if (!en.title || !Number.isFinite(en.lat) || !Number.isFinite(en.lng)) return dom;
    if (Number.isFinite(lat) && GParse.distanceKm(lat, lng, en.lat, en.lng) > 1 + en.sizeKm) return dom;
    return GParse.targetFrom(en, { title: dom.title });
  } catch (e) {
    return dom;
  }
}

async function lookup(msg, sender) {
  const typed = String(msg.query || '').trim(); // the popup's search box; empty = the mapy.com place itself
  const lat = Number(msg.lat), lng = Number(msg.lng);
  const lang = MATCH_LANG; // always English, whatever the page or browser language
  const name = String(msg.name || '').trim();
  const openUrl = searchUrl(typed || GParse.cleanName(name), lat, lng, lang);
  if (!name && !typed) return { ok: false, error: 'not_found', openUrl };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, error: 'no_match', detail: 'mapy.com did not show where this place is.', openUrl };
  }
  const ref = msg.ref && Number.isSafeInteger(msg.ref.id) ? `${msg.ref.source}:${msg.ref.id}` : '';
  const key = [ref || `${name.toLowerCase()}|${lat.toFixed(5)}|${lng.toFixed(5)}`, typed.toLowerCase()].join('|');
  const tabId = sender && sender.tab ? sender.tab.id : null;
  if (tabId != null) latestKeyByTab.set(tabId, key);
  const isStale = () => tabId != null && latestKeyByTab.get(tabId) !== key;

  if (!msg.fresh) { // the popup's Search / Try again always asks Google again
    const cached = GCache.answerFrom((await readCache())[key], Date.now(), openUrl);
    if (cached) {
      if (cached.ok) prefetchReviews(cached.place, lang);
      return cached;
    }
  }

  if (!inflight.has(key)) {
    const run = async () => {
      const target = await mapyTarget(msg, lat, lng);
      if (typed) target.query = typed;
      return fetchPlace({ target, isStale });
    };
    inflight.set(key, run().finally(() => inflight.delete(key)));
  }
  let outcome;
  try {
    outcome = { ok: true, value: await inflight.get(key) };
  } catch (e) {
    outcome = { ok: false, error: e.code || 'network', detail: e.message };
  }
  // Matches and "nothing on Google Maps" are kept (not partial matches, nor errors that may pass).
  const entry = GCache.entryFor(outcome, Date.now());
  if (entry) await writeCache(key, entry).catch(() => {});
  if (!outcome.ok) return { ...outcome, openUrl };
  prefetchReviews(outcome.value.place, lang);
  return { ok: true, ...outcome.value };
}

const reviewPages = new Map(); // in-memory cache of review pages, newest last
const reviewInflight = new Map(); // same key → one shared request
const latestReviewReqByTab = new Map(); // tabId → newest review request id; older ones are dropped before hitting Google
const REVIEW_PAGES_MAX = 100;
const FID_RE = /^0x[0-9a-f]+:0x[0-9a-f]+$/i;

/** One page of a place's Google reviews: { ok, reviews, nextToken } or { ok: false, error }. */
async function reviewsPage(msg, sender) {
  const fid = String(msg.fid || '');
  const sort = Number(msg.sort);
  const token = msg.token ? String(msg.token) : null;
  const lang = MATCH_LANG; // always English, whatever the page or browser language
  if (!FID_RE.test(fid) || ![1, 2, 3, 4].includes(sort)) return { ok: false, error: 'not_found' };

  const key = [fid, sort, token || '', lang].join('|');
  if (reviewPages.has(key)) return { ok: true, ...reviewPages.get(key) };
  const tabId = sender && sender.tab ? sender.tab.id : null;
  const req = String(msg.req || '');
  if (tabId != null && req) latestReviewReqByTab.set(tabId, req);
  const isStale = () => tabId != null && req !== '' && latestReviewReqByTab.get(tabId) !== req;
  if (!reviewInflight.has(key)) {
    reviewInflight.set(key, action(() => fetchReviewsPage(key, fid, sort, token, lang), isStale)
      .finally(() => reviewInflight.delete(key)));
  }
  try {
    return { ok: true, ...(await reviewInflight.get(key)) };
  } catch (e) {
    return { ok: false, error: e.code || 'network', detail: e.message };
  }
}

async function fetchReviewsPage(key, fid, sort, token, lang) {
  const text = await googleGet(GParse.reviewsUrl(fid, sort, token, lang));
  let page;
  try {
    page = GParse.parseReviewsPage(text);
  } catch (e) {
    throw new LookupError('parse', 'Review data could not be read.');
  }
  reviewPages.set(key, page);
  if (reviewPages.size > REVIEW_PAGES_MAX) reviewPages.delete(reviewPages.keys().next().value);
  return page;
}

/**
 * Google's reviews endpoint takes ~4 s, so the first page is fetched as soon as the place is known:
 * by the time the user switches to Reviews it is usually ready. (One request per opened place.)
 */
function prefetchReviews(place, lang) {
  if (place && place.fid) reviewsPage({ fid: place.fid, sort: GParse.REVIEW_SORT.relevant, token: null, lang }, null);
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'gx-lookup') return lookup(msg, sender);
  if (msg && msg.type === 'gx-reviews') return reviewsPage(msg, sender);
  return undefined;
});
