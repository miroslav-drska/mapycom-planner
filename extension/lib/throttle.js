/*
 * Spaces out *actions* (one user click = one action), not single requests: an action's own
 * requests run back to back, like a real page load, while separate actions start at least
 * gapMs apart. Actions may overlap, so a slow one never holds up the next beyond the gap.
 */
(function (root) {
  'use strict';

  function createThrottle(gapMs) {
    let nextStart = 0;
    /** Run fn in the next free slot; if isStale() says nobody wants it any more by then, skip it. */
    return function action(fn, isStale) {
      const now = Date.now();
      const start = Math.max(now, nextStart);
      nextStart = start + gapMs;
      return (async () => {
        if (start > now) await new Promise((r) => setTimeout(r, start - now));
        if (isStale && isStale()) {
          const e = new Error('stale');
          e.code = 'stale';
          throw e;
        }
        return fn();
      })();
    };
  }

  root.GThrottle = { createThrottle };
})(typeof globalThis !== 'undefined' ? globalThis : this);
