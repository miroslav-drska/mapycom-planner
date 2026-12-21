/*
 * What the background keeps of a lookup, and for how long: a whole match 24 h; "nothing on Google Maps"
 * (no_match, not_found) 12 h, so a place without a match is not searched again on every click. Errors that
 * may pass (consent, bot check, network, parse, stale) and partial matches are never kept.
 */
(function (root) {
  'use strict';

  const TTL_MS = 24 * 60 * 60 * 1000;
  const MISS_TTL_MS = 12 * 60 * 60 * 1000;
  const MISSES = ['no_match', 'not_found'];

  /** outcome: { ok: true, value } | { ok: false, error, detail } → the entry to store, or null. */
  function entryFor(outcome, now) {
    if (outcome.ok) return outcome.value && !outcome.value.partial ? { t: now, value: outcome.value } : null;
    return MISSES.includes(outcome.error) ? { t: now, miss: { error: outcome.error, detail: outcome.detail } } : null;
  }

  const isFresh = (entry, now) => !!entry && now - entry.t < (entry.miss ? MISS_TTL_MS : TTL_MS);

  /** The lookup's answer from a stored entry, or null when there is none or it is too old. */
  function answerFrom(entry, now, openUrl) {
    if (!isFresh(entry, now)) return null;
    if (entry.miss) return { ok: false, error: entry.miss.error, detail: entry.miss.detail, openUrl };
    return { ok: true, cached: true, ...entry.value };
  }

  root.GCache = { entryFor, isFresh, answerFrom };
})(typeof globalThis !== 'undefined' ? globalThis : this);
