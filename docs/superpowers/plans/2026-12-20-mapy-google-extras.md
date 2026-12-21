# Mapy.com Google Extras Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Firefox extension that adds "Photos / Reviews / Google Maps ↗" to the mapy.com place panel and shows Google Maps photos and reviews in an in-page gallery.

**Architecture:** Pure parser module (`lib/gparse.js`, no browser APIs) turns Google Maps HTML/JSON into a normalised place. Background script does fetching, caching and throttling. Content script injects buttons into mapy.com and renders a shadow-DOM modal.

**Tech Stack:** Firefox MV3, plain JS (no build, no deps). Tests run in headless Firefox via WebDriver BiDi (Python + `websockets`, in a uv venv).

**Spec:** `docs/superpowers/specs/2026-12-20-mapy-google-extras-design.md`

## Global Constraints
- `browser_specific_settings.gecko.strict_min_version` = `"128.0"`; id `mapy-google-extras@local`.
- Host permissions only: `https://mapy.com/*`, `https://*.mapy.com/*`, `https://mapy.cz/*`, `https://*.mapy.cz/*`, `https://www.google.com/*`. Permissions: `storage`.
- No forged headers; Google requests use the browser's own headers/cookies (`credentials: "include"`).
- ≥1500 ms between Google lookups; cache TTL 24 h, max 200 places.
- Photo URL sizing suffix: `=w<W>-h<H>-k-no` (thumb 400×300, full 1600×1200).

## Review Focus
1. Google consent redirect (`consent.google.com`) or captcha (`/sorry/`, HTTP 429) → clear message + "Open Google Maps" link, no retry loop. Test: `classifyBlock()` in Task 1.
2. Search returns several places → nearest + most similar name wins, not first. Test: `pickBest` with distant exact-name vs near similar.
3. Place with no reviews / no photos (`p[175]` null) → empty-state text, no exception. Test: `normalizePlace` on stripped place.
4. mapy.com SPA navigation between places → old buttons/modal replaced, never duplicated. Checked in E2E (Task 4) by clicking two POIs.
5. Coordinates with S/W hemispheres → negative numbers. Test: `parseMapyCoords("33.1S, 70.5W")`.

---

### Task 1: Parser module + test harness
**Files:** Create `extension/lib/gparse.js`, `tests/unit.html`, `tests/unit.js`, `tests/bidi.py`, `tests/run_unit.py`, `tests/fixtures/{search.html,search.json.txt,place.json.txt}`

**Interfaces – Produces** (global `GParse`, also usable as module-less script):
- `extractDataUrl(html: string) -> string|null` — absolute `https://www.google.com…` URL; prefers `/search?tbm=map…`, else `/maps/preview/place?…` without `&sig=`; decodes `&amp;`.
- `parseResponse(text: string) -> Array<placeArray>` — strips `)]}'` line and trailing `/*""*/`.
- `normalizePlace(p) -> {name, category, rating, ratingCount, address, lat, lng, placeId, fid, mapsUrl, photos:[{url,source:'place'|'review'}], reviews:[{author, avatar, when, rating, text, photos:[url]}]}`
- `pickBest(places: normalized[], target:{name,lat,lng}) -> normalized|null`
- `photoUrl(base, w, h) -> string`; `parseMapyCoords(text) -> {lat,lng}|null`; `classifyBlock(finalUrl, status, text) -> null|'consent'|'captcha'`.

- [ ] Step 1: tests in `tests/unit.js` using fixtures: search fixture yields ≥1 place named "Lokál Dlouhá…" with rating 4.4, 5 reviews each having author+rating 1..5; place fixture "Pražský hrad" yields ≥50 photos, no avatar (`/a/`, `/a-/`) URLs, no duplicates; Review Focus tests 1,2,3,5.
- [ ] Step 2: `python tests/run_unit.py` → FAIL (GParse undefined).
- [ ] Step 3: implement `gparse.js` (defensive `at(obj, ...path)` getter).
- [ ] Step 4: `python tests/run_unit.py` → all PASS.

### Task 2: Background service (fetch, cache, throttle)
**Files:** Create `extension/background.js`, `extension/manifest.json`, `extension/icons/icon.svg`
**Interfaces – Consumes:** GParse. **Produces:** message `{type:'gx-lookup', name, lat, lng, query?}` → `{ok:true, place, candidates:n}` | `{ok:false, error:'consent'|'captcha'|'not_found'|'parse'|'network', detail, openUrl}`; `{type:'gx-open', url}` opens a tab.
- [ ] Step 1: E2E check (in Task 4 runner) calls lookup from an extension-context page and expects `ok:true` for "Lokál Dlouhá" @ 50.0907,14.4258.
- [ ] Step 2: implement: cache key `lang|query|lat.toFixed(3)|lng.toFixed(3)`, in-flight Map, throttle chain.

### Task 3: Content script (buttons + modal gallery)
**Files:** Create `extension/content.js`
**Interfaces – Consumes:** lookup message; GParse.parseMapyCoords, GParse.photoUrl.
- Row `#gx-row` inserted after `.detail2 .header .actions` (fallback: end of `.detail2 .header`); re-ensured via MutationObserver (rAF-throttled); keyed by URL `source:id` + h1 text.
- Modal: closed shadow root on `#gx-host`; header (Google name, rating ★ (count), address, "Google Maps ↗"), search input + "Search" to re-query, tabs Photos (n) | Reviews (n); lightbox with ←/→/Esc, counter, attribution "Photo from Google Maps".

### Task 4: E2E verification + README
**Files:** Create `tests/run_e2e.py`, `README.md`
- [ ] Install extension temporarily via BiDi, set Google `SOCS` cookie (simulates user's consent), open mapy.com Prague Castle area, click a POI, assert `#gx-row` exists, click Photos, assert ≥1 `img` in gallery, screenshot; click second POI, assert exactly one `#gx-row`.
- [ ] README: install via `about:debugging` → Load Temporary Add-on, limits, how it works.
