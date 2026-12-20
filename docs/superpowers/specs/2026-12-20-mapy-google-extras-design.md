# Mapy.com → Google photos & reviews (Firefox extension) — design

## Intent
Keep using mapy.com, but when a place is open, optionally see Google Maps photos and
reviews of the same place in a simple gallery popup, without leaving mapy.com.

## Goals / non-goals
- Goals: buttons in the mapy.com place panel ("Photos", "Reviews", "Google Maps ↗");
  in-page modal with photo grid + full-size viewer and a review list; correct place matching.
- Non-goals: replacing mapy.com features, writing reviews, every review Google has
  (we show what Google's place data embeds, ~5 reviews; the link opens the rest).
- Anti-goals: hammering Google (captchas), breaking mapy.com UI, leaking anything to third parties.

## Approaches considered
1. **Google Places API (official)** — reliable, but the user's demo key returns no photos and
   no reviews (verified 2026-12-20: every other field works, `photos`/`reviews` come back empty).
   Rejected.
2. **Open Google Maps in a popup window** — zero parsing, but Google's UI, not a gallery. Kept only
   as the "Google Maps ↗" link.
3. **Scrape Google Maps' own JSON from the user's browser (chosen by user).** The extension's
   background script fetches the same URLs Google Maps' web app loads, with the user's real
   Firefox headers and cookies. No forged/rotated headers: they would conflict with the real
   browser fingerprint and look *more* bot-like. Staying under limits comes from low volume:
   only on click, results cached, requests spaced out.

## How it works (verified against live responses)
- **Mapy.com side (content script)**: place panel is `.detail2 .header` with `h1` (name),
  `.actions` (button row); coordinates in `.coordinates-para` as `50.0918186N, 14.4037506E`.
  URL carries `source=…&id=…` when a place is open; its `x/y` are the map centre (fallback only).
  Inject our button row after `.actions`; re-check on DOM mutations / URL changes.
- **Google side (background script)**:
  1. `GET https://www.google.com/maps/search/<name>/@<lat>,<lng>,17z?hl=<lang>` → HTML.
  2. Take the preloaded data URL from it: `<link href="/search?tbm=map&…pb=…">` (normal case) or
     `/maps/preview/place?…` (direct hit; drop `&sig=…`, otherwise Google answers in binary).
  3. `GET` that URL → `)]}'`-prefixed JSON. Search: candidates at `d[0][1][i][14]`;
     place: `d[6]`.
  4. Pick the candidate best matching name similarity + distance to mapy.com coordinates.
  5. Normalise: name `p[11]`, rating `p[4][7]`, count `p[4][8]`, address `p[39]`,
     lat/lng `p[9][2..3]`, place id `p[78]`, reviews `p[175][9][0][0][i][0]` (author `[1][4][5][0]`,
     avatar `[1][4][5][1]`, when `[1][6]`, stars `[2][0][0]`, text `[2][15][0][0]`, photos
     `[2][2][j][1][6][0]`). Photos: every `lh*.googleusercontent.com/{p,grass-cs,gps-cs-s,gpms-cs-s,geougc-cs}/…`
     URL in the place, deduped; sized with `=w<W>-h<H>-k-no`.
  - Paginated reviews endpoint (`/maps/rpc/listugcposts`) returns 403 without Google's own JS
    tokens → not used.
- **Limits hygiene**: cache 24 h (storage.local, ~200 places), dedupe in-flight lookups,
  ≥1.5 s between Google lookups; detect consent redirect / `/sorry/` captcha / 429 and tell the
  user what to do (open Google Maps once) instead of retrying.
- **UI**: shadow-DOM modal over the page; header with Google's name/address/rating (so a wrong
  match is visible) + editable search box to re-query; tabs Photos | Reviews; photo grid →
  lightbox (←/→/Esc); review cards with stars, author, date, text, photos. English labels.

## Constraints
Firefox MV3 (min 128), no build step, no dependencies. Fragile by nature: Google can change
array positions — parsing is defensive and failures say "couldn't read Google's data".

## Left to the builder
Exact styling, scoring weights for matching, cache size.
