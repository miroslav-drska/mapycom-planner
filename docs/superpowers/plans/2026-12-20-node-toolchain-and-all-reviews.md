# Node toolchain + all reviews Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move tooling to Node (web-ext, node:test, JS BiDi E2E) and show all Google reviews (paginated, sortable) with their photos.

**Architecture:** `extension/` stays build-free. `lib/gparse.js` gains `reviewsUrl` + `parseReviewsPage`; background gains a `gx-reviews` message; content gains sort/“Load more”. Tests: `tests/unit/*.test.mjs` (node:test, loads gparse via `createRequire`), `tests/e2e/*.mjs` (BiDi over Node `WebSocket`).

**Tech Stack:** Node 26, web-ext (devDependency), Firefox 162 for E2E.

**Spec:** `docs/superpowers/specs/2026-12-20-node-toolchain-and-all-reviews-design.md` (+ original `2026-12-20-mapy-google-extras-design.md`)

## Global Constraints
- No runtime dependencies in `extension/`; no bundler.
- npm scripts: `test` (unit), `test:e2e` (all e2e), `lint` (web-ext lint), `build` (web-ext build → `dist/`), `start` (web-ext run on mapy.com), `sign` (web-ext sign, unlisted).
- Reviews endpoint values exactly as in the spec; sort enum: 1 relevant, 2 newest, 3 highest, 4 lowest.

## Review Focus
1. Reviews endpoint fails/blocked → embedded reviews still shown (fallback), no blank tab. Test: E2E unaffected + background code path.
2. Sort change mid-pagination → token reset (sort must match token). Test: unit `reviewsUrl` + content resets state.
3. Duplicate reviews across pages → deduped by id. Test: unit parse of page1+page2 fixtures.
4. Photos from later review pages appended without duplicating existing photos. Test: E2E photo count grows.
5. Load more pressed twice quickly → one request. Test: content disables button while loading.

---

### Task 1: Node toolchain + port unit tests
**Files:** Create `package.json`, `tests/unit/gparse.test.mjs`, `tests/unit/load.mjs`; Delete `tests/unit.js`, `tests/unit.html`, `tests/run_unit.py`.
- [ ] Port the 15 existing unit tests verbatim in meaning; `npm test` → 15 pass.
- [ ] `npm run lint` → 0 errors.

### Task 2: JS E2E driver
**Files:** Create `tests/e2e/bidi.mjs` (Browser class: start/cmd/goto/js/screenshot/setCookie/installExtension/click/close), `tests/e2e/main.e2e.mjs`, `tests/e2e/consent.e2e.mjs`; Delete Python E2E files.
- [ ] Same checks as Python versions; `npm run test:e2e` → all pass.

### Task 3: Paginated reviews parser
**Files:** Modify `extension/lib/gparse.js`; fixtures `tests/fixtures/reviews-p1.json.txt`, `reviews-p2.json.txt`.
**Produces:** `reviewsUrl(fid, sort, token, lang) -> string`; `parseReviewsPage(text) -> {reviews: Review[], nextToken: string|null}`; Review = `{id, author, avatar, when, rating, text, photos, response}`.
- [ ] Tests: p1 → 10 reviews with author/rating/when, ≥1 text; p2 → 20, ids disjoint from p1, nextToken string; URL equals spec payload for first & next page.

### Task 4: Background + UI
**Files:** Modify `extension/background.js`, `extension/content.js`.
**Produces:** message `{type:'gx-reviews', fid, sort, token, lang}` → `{ok, reviews, nextToken}` | `{ok:false, error}`.
- [ ] E2E: Reviews tab shows ≥10 reviews; “Load more” → ≥20; sort “Newest” reloads list; Photos “Load more photos” increases count.
- [ ] README updated; `npm run build` → `dist/*.zip|xpi`.
