# Precise Google matching + eager lookup — design (follow-up)

## Intent
Find the right Google Maps place for more mapy.com places, and never a wrong one. Always compare in
English on both sides, whatever the user's browser or mapy.com language. Look the place up as soon as it
is opened on mapy.com, so Photos / Reviews are ready (or greyed out) before the user clicks.

## Goals / non-goals / anti-goals
- Goals: measured precision on the 102-place golden set (before → after); more signals than the name;
  English everywhere (search, reviews, Maps link); place + first review page fetched on open; each button
  greyed out on its own when Google has nothing for it.
- Non-goals: official Places API, new UI.
- Anti-goals: a wrong place shown confidently; Google "unusual traffic" checks from too many requests
  (hard cap: **4 searches per place**, stop at the first confident match).

## Approaches
1. **Staged searches + strong evidence (chosen, approved by user).** mapy.com detail gives website, phone,
   address, city, zip, aliases. Search Google in order: English name + city → local name → street address →
   the kind of place at the exact coordinates (zoomed in). Website-domain / phone match = near-proof.
   Stop as soon as a match is confident.
2. One broad search with heavier scoring only — cheaper but can't find places Google ranks below the
   first page for the name; rejected.
3. Always run all searches and vote — most precise but 4× traffic on every opened place; rejected (captcha risk).

## Decided
- Golden set first: label `expect` for all 102 entries, fix `match.test.mjs` to the new `target` shape,
  record before/after accuracy.
- mapy.com: parse website(s), phone(s), city, zip, English/other aliases into the target.
- Google: parse website and phone from place data; use them as evidence in `matchPlace`.
- Queries (max 4): `title + city`, `local`, `street houseNumber, city`, `type` at the point at high zoom.
- `lang = 'en'` forced for lookup, reviews and the Google Maps ↗ link.
- Content script: lookup on open (already there) prefetches review page 1; Photos disabled when 0 photos,
  Reviews disabled when 0 reviews; both disabled on no match.
- Cache key bumped; README updated (lookup on open, English, new matching rules).

## Left to the builder
Exact score weights, Google array positions for website/phone (verify against fixtures), whether the
coordinate search uses the type or a generic query, golden labels where Google's answer is ambiguous
(prefer `null` — better no match than a wrong one).
