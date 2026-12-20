# Precise Google matching + eager lookup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Match more mapy.com places to the right Google Maps place (never a wrong one) using contact data, city, address and a coordinate search, all in English, looked up as soon as a place opens.

**Architecture:** `lib/mapy.js` and `lib/gparse.js` gain the new evidence (websites, phones, city, aliases); `GParse.lookupQueries` returns up to 4 staged queries; `matchPlace` scores contact matches; `background.js` runs queries in order and stops when `settled`. The golden set (102 real places) measures accuracy before and after.

**Tech Stack:** Plain JS Firefox MV3 extension, `node:test`, live recorder `tests/golden/record.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-20-precise-matching-design.md`

## Global Constraints

- Max **4** Google searches per place; stop at the first confident (`settled`) match.
- `lang = 'en'` for every Google request (search, details, reviews) and for the Google Maps ↗ link (`hl=en`), whatever the page/browser language.
- Better no match than a wrong one: golden entries where Google's answer is ambiguous get `expect: null`.
- No dependencies, no build step; every Google array read goes through `GParse.at`.
- The project is not a git repo: "checkpoint" steps mean run the full unit suite, no commit.

## Review Focus

- Shared phone numbers (a city switchboard, a chain's hotline) must not prove identity on their own → phone counts only within the match radius and only when the candidate's name shares ≥ 1 name word or d ≤ 0.2 km (test in Task 3).
- Website on a generic host (facebook.com, instagram.com, wikipedia.org, the city's tourism site like salzburg.info shared by many sights) must not count → host blocklist + domain must not be shared by two candidates (test in Task 3).
- mapy.com `www` URLs carry tracking params (`?utm_source=mapy.com…`) and `www.` → compare registrable host only (test in Task 1).
- Unnamed places ("Rozhledna") with a coordinate search must still respect the 300 m radius (golden test, Task 2/3).
- A user-typed search in the popup stays a single query (test in Task 2).

---

### Task 1: Evidence fields from mapy.com and Google

**Files:**
- Modify: `extension/lib/mapy.js` (`parseDetail`), `extension/lib/gparse.js` (`normalizePlace`, `targetFrom`, new `hostOf`, `phoneKey`)
- Test: `tests/unit/mapy.test.mjs`, `tests/unit/gparse.test.mjs`

**Interfaces:**
- Produces: `Mapy.parseDetail(answer)` → adds `websites: string[]`, `phones: string[]`, `city: string` (English), `aliases: string[]` (English aliases + autoAliases.en, deduped); `houseNumber` also reads `address.house_num`.
- Produces: `GParse.normalizePlace(p)` → adds `website: string|null` (`p[7][0]`), `phone: string|null` (`p[178][0][3]`, digits).
- Produces: `GParse.hostOf(url) → string` (lowercase host without `www.`, '' if invalid); `GParse.phoneKey(s) → string` (last 9 digits).
- Produces: `GParse.targetFrom(en, cs)` → also carries `websites, phones, city, aliases`.

- [ ] **Step 1: Write failing tests**
  - `mapy.test.mjs`: Mirabell fixture → `websites` contains `https://www.salzburg.info/en/sights/top10/mirabell-palace-gardens`, `city === 'Salzburg'`, `aliases` includes `'Schloss Mirabell'`. A hand-built firm answer `{poi:{title:'Zoo Praha', extend:{contact:{phone:{value:[{countrycode:'+420',number:'296112111'}]}, www:{value:[{url:'https://www.zoopraha.cz?utm_source=mapy.com'}]}}, address:{house_num:'120/3', street:'U trojského zámku', city:'Prague'}}}}` → `phones` `['+420296112111']`, `websites[0]` starts `https://www.zoopraha.cz`, `houseNumber === '120/3'`.
  - `gparse.test.mjs`: `place.json.txt` (Pražský hrad) → `website === 'https://www.hrad.cz/'`, `phone === '224372423'`. `hostOf('https://www.zoopraha.cz?utm_source=x') === 'zoopraha.cz'`; `phoneKey('+420 224 372 423') === phoneKey('224372423')`.
- [ ] **Step 2:** `npm test` → new tests FAIL.
- [ ] **Step 3:** Implement. mapy contact comes in two shapes: firm `extend.contact.{www,phone}.value[]` and osm `extend.poi.contact.{www,phone}[]` (items `{url}` / `{countrycode, number}` or strings); read both.
- [ ] **Step 4:** `npm test` → new tests PASS (the 2 known golden failures remain until Task 2).

### Task 2: Staged queries + labelled golden set (baseline)

**Files:**
- Modify: `extension/lib/gparse.js` (`lookupQueries`, `searchUrl`), `tests/golden/record.mjs`, `tests/fixtures/golden.json`, `tests/unit/match.test.mjs`

**Interfaces:**
- Consumes: Task 1 target fields.
- Produces: `GParse.lookupQueries(target) → Array<{ q: string, zoom: number }>`, max 4, deduped by `q`, in order:
  1. `title, city` (just `title` if no city or title already contains city) — zoom 17
  2. `local` (if different from title) — zoom 17
  3. `street houseNumber, city` (only if street and houseNumber) — zoom 19
  4. `type` (or `'point of interest'` when no type) — zoom 20 (coordinate search right at the point)
  - Unnamed: `[type@20]` only. Typed query: `[{ q: query, zoom: 17 }]` only.
- Produces: `GParse.searchUrl(query, lat, lng, lang, zoom = 17)`.

- [ ] **Step 1: Write failing tests** in `match.test.mjs`: `lookupQueries` for Karlštejn target (title `Karlštejn Castle`, city `Karlštejn`) → first `q` is `'Karlštejn Castle'` (contains city); for Zoo Praha → includes `'U trojského zámku 120/3, Prague'` at zoom 19; never > 4 entries; typed query → exactly 1. Switch the golden loop to `entry.target` and `entry.candidates[q]`; print accuracy `correct/total` and wrong-place count via `console.log` in an `after` hook.
- [ ] **Step 2:** Update `record.mjs` to record Task 1 fields (`website`, `phone` per candidate) and candidates for every query from the new `lookupQueries` (keyed by `q`, using its zoom). Run `npm run record:golden` (live, ~15 min).
- [ ] **Step 3: Label `expect`** for all 102 entries: array of acceptable Google names, or `null` when Google has no clearly-same place. Judge from target name/aliases/type vs candidate name/category/address/distance. Keep existing named tests (`Rozhledna` → null, Malá Strana St. Nicholas, Šumava, Lipno) consistent with new data — update their fixture keys, not their intent.
- [ ] **Step 4:** Implement `lookupQueries`/`searchUrl`. Run `npm test`; record **baseline** accuracy (current `matchPlace`) in the plan's notes below. Wrong-place count must be reported separately from misses.

### Task 3: Stronger matching

**Files:**
- Modify: `extension/lib/gparse.js` (`matchPlace`, `labelsOf`)
- Test: `tests/unit/match.test.mjs`

**Interfaces:**
- Consumes: Task 1/2.
- Produces: `matchPlace(places, target)` → `how` may also be `'contact'`. `settled` treats `'contact'` like `'name'`.

- [ ] **Step 1: Write failing tests:**
  - candidate 0.4 km away named differently but `hostOf(website)` equals a target website host → match, `how === 'contact'`.
  - same website host on two candidates → not `'contact'`.
  - website `facebook.com/...` or host in `GENERIC_HOSTS` (`facebook.com, instagram.com, wikipedia.org, google.com, booking.com, tripadvisor.com`, plus any host shared by ≥ 2 candidates) → ignored.
  - phone match with no shared name word at 0.5 km → no match; at 0.15 km → match.
  - `labelsOf` includes `aliases`: target title `Mirabell Palace`, alias `Schloss Mirabell`, candidate `Schloss Mirabell` → `'name'`.
  - Golden: wrong-place count = 0, accuracy ≥ baseline + any gain; all golden tests pass.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement. Contact score `12 + kind - d/radius` (beats name). Aliases appended to labels (cleaned).
- [ ] **Step 4:** `npm test` → all PASS. Write after-accuracy next to baseline below.

### Task 4: Background — staged search, English everywhere, eager reviews

**Files:**
- Modify: `extension/background.js`, `extension/content.js`, `README.md`

**Interfaces:**
- Consumes: `lookupQueries` objects `{q, zoom}`, `searchUrl(q, lat, lng, 'en', zoom)`.

- [ ] **Step 1:** `fetchPlaceNow` iterates `lookupQueries(target)` (≤ 4), passes zoom, breaks on `settled`. `CACHE_KEY` → `'gx-cache-4'` (add `'gx-cache-3'` to the removed list).
- [ ] **Step 2:** Force English: in `background.js` `lookup`/`reviewsPage` ignore `msg.lang` and use `'en'`; in `content.js` set `const lang = 'en'` and `mapsSearchUrl` appends `?hl=en`.
- [ ] **Step 3:** Row state: Photos disabled when `place.photos.length === 0`; Reviews disabled when `(ratingCount ?? reviews.length) === 0` (already so — verify); `prefetchReviews` already fires after lookup (verify it runs on the open-place lookup, not only the popup).
- [ ] **Step 4:** README: "How it works" — lookups start when a place opens; everything in English; queries (name+city, local name, address, coordinate search; max 4, stop when sure); website/phone evidence. Remove "never just because you opened a place".
- [ ] **Step 5:** `npm test && npm run lint` → pass; `npm run test:e2e` → pass (live; report any failures with output).

## Notes (filled during execution)

- Baseline accuracy (Task 2, current matchPlace, re-recorded golden set; expect items are names or `{ name, maxKm }`): 96/102 correct, 3 wrong-place (Rupertinum → "220GRAD Rupertinum" café; Wasserspiele Hellbrunn → Hellbrunn Palace; Linden in Freisaal → Schloss Freisaal), 3 missed (2 unnamed viewpoints labelled to a pin on the point; Zlatá ulička ticket office → Golden Lane). Todo invariants for Task 3: queries 3+4 alone match 48 candidates outside expect; cross-match test (city word counts as a name word).
- After (Task 3, contact evidence + aliases + query kinds + kinds of place): 99/102 correct, 0 wrong-place, 3 missed (the same 2 unnamed viewpoints and Zlatá ulička ticket office → Golden Lane). Rupertinum now → "Museum der Moderne Salzburg" (website + same address); Wasserspiele Hellbrunn and Linden in Freisaal → no match. Both Task 3 invariants pass (queries 3+4 alone: 0 matches outside expect; no cross-place matches).
