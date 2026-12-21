# Mapy.com – Google photos & reviews (Firefox extension)

Use mapy.com as usual. When you open a place, three extra buttons appear under the place's
action row (Trasa / Uložit / Sdílet / Výlet):

- **📷 Google photos**: a gallery of the place's Google Maps photos (place photos + photos from reviews).
  Click a photo for full size; ← / → to browse, Esc to close. **Load more photos from reviews** keeps
  adding photos from further review pages.
- **★ Google reviews**: Google Maps reviews of the place, sortable (most relevant, newest, highest,
  lowest), with **Load more reviews** to page through all of them.
- **Google Maps ↗**: opens the place on Google Maps in a new tab.

The popup header shows which Google place was matched (name, rating, address). When Google Maps has
nothing that is clearly the same place, the popup says so (and names Google's closest result)
instead of showing another place's photos. If you know the place's name on Google Maps, type it into
the search box in the popup and press **Search**.

## Install

**Try it (until Firefox restarts):**
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `extension/manifest.json` (or `dist/mapy-google-extras.xpi`).

Or run `npm start`: it opens a separate Firefox profile with the extension loaded on mapy.com.

**Keep it installed:** regular Firefox only keeps signed add-ons. Sign it for free as an *unlisted*
add-on (only you get the file, it isn't published):
1. Create API credentials at https://addons.mozilla.org/developers/addon/api/key/ (needs a Firefox account).
2. `WEB_EXT_API_KEY=… WEB_EXT_API_SECRET=… npm run sign`
3. Open the signed `.xpi` from `dist/` in Firefox and confirm the install.

**Publish on Firefox Add-ons:** see [AMO_LISTING.md](./AMO_LISTING.md) for copy-ready listing text,
reviewer notes, and the submission checklist. The add-on's [privacy policy](./PRIVACY.md) must be
available at its public GitHub URL when you submit the listing.

## How it works

No API key. As soon as a place opens on mapy.com, the extension asks Google Maps for it the same way
the Google Maps website does, and reads the place data Google Maps preloads for that page. Everything
is looked up in English (and the Google Maps link opens in English), whatever language mapy.com or
your browser uses. If Google has no photos, or no reviews, for the place, that button is greyed out.

It tries up to 4 searches, in this order, and stops as soon as it is sure:
1. the English name plus the city, around the mapy.com point;
2. the local name (abroad, mapy.com shows a translated name with the local one under it);
3. the street address;
4. the kind of place ("restaurant", "castle"…) right at the point — for a place without a name only
   when mapy.com has its website or phone, the one thing that could prove a match there.

A Google result is used only if it is the same place:
- its pin is near the mapy.com point: within 1 km for an ordinary place, 2 km for a mountain, 30 km
  for an area (national park, lake, airport, village…), and only 300 m when mapy.com's name is just
  the kind of place ("Rozhledna", an unnamed watchtower);
- and it shares the words that name the place, not just the kind of place ("Hrad **Karlštejn**").
  Close by, half of those words are enough; for the wide areas all of them must be there. City names
  don't count as name words — unless the name is just the city and the kind of place ("Prague Castle"):
  then all of it must be there, with no words of the result's own.

A website or phone number that mapy.com and Google agree on is strong evidence. A website counts only
if it is unique to the place (not facebook, instagram, wikipedia, google, booking, tripadvisor, nor a
site shared by several results); a shared phone number must come with a similar name or a pin within
200 m. A bare address pin is never a match.

Of the results that pass, the best match nearest the point wins. If none passes, it shows no match
(and greys out both buttons). A search you type in the popup is matched against your words, within
5 km. Reviews come page by page from the
endpoint behind the reviews panel in Google Search's local results.
The requests come from your own Firefox with its own headers and cookies; nothing is faked. If you're
signed in to Google, these lookups may show up in your Google Maps / Web & App Activity history, just
like searching Google Maps yourself.

To stay well clear of Google's limits it:
- asks once per place you open (never for places you don't open), and starts at most 4 searches per place,
- caches each place for 24 hours, and a place with no match on Google Maps for 12 hours (up to 200
  places; **Search** / **Try again** asks Google again), and review pages in memory for a short while,
- starts separate lookups at least 1.5 s apart, and gives up on a request after 15 s.

To be fast, the requests of one lookup go back to back (like opening the page in Google Maps would),
the lookup starts when a place opens, and the first page of reviews is fetched right after the place
is found, so the Reviews tab is usually ready when you switch to it.

If Google shows a cookie-consent page or an "unusual traffic" check, the popup says so and links to
Google Maps. Answer it there once, then reopen the popup (or press **Search** / **Try again**).

## Limits

- **Photos:** place photos plus photos attached to reviews, which grow as you load more review pages.
  Google's full photo album isn't available this way; "See all photos on Google Maps ↗" opens it.
- **This reads Google Maps' internal data**, which Google can change at any time, and doing so is
  outside Google's terms of service. If Google changes its format, the popup will say the data
  could not be read; `extension/lib/gparse.js` is the one place to fix. The review endpoint and its
  layout come from [google-maps-review-scraper](https://github.com/YasogaN/google-maps-review-scraper)
  (MIT); check that project first when reviews break.
- **When mapy.com's own English details can't be had**, the place is matched by the name the panel
  shows (in the page's language), without its city, website, phone or other names, so matches are rarer.

## Development

Needs Node.js ≥ 22 and Firefox. `npm install` once.

```
extension/                 the add-on itself (plain JS, no build step)
  manifest.json            Firefox MV3, min Firefox 142
  lib/gparse.js            pure parsing/matching helpers (no browser APIs)
  lib/throttle.js          spaces out lookups (one click = one action)
  lib/cache.js             what the lookup cache keeps, and for how long
  background.js            Google requests, cache, throttle
  content.js               mapy.com buttons + gallery popup (shadow DOM)
tests/
  unit/                    node:test unit tests for gparse.js against saved Google responses (fixtures/)
  fixtures/golden.json     Google's real answers for 102 mapy.com places, with the right match for each
  golden/record.mjs        re-records golden.json from Google (`npm run record:golden`)
  e2e/                     installs the extension in a throwaway headless Firefox and drives live
                           mapy.com + Google Maps over WebDriver BiDi; screenshots go to tests/out/
```

| Command | What it does |
|---|---|
| `npm test` | unit tests (offline, fast) |
| `npm run test:e2e` | live end-to-end tests (`HEADED=1` to watch) |
| `npm run record:golden` | re-record Google's answers for the place-matching tests (live) |
| `npm run lint` | Mozilla's add-on linter |
| `npm start` | Firefox with the extension, on mapy.com |
| `npm run build` | `dist/mapy-google-extras.xpi` (unsigned) |
| `npm run sign` | signed `.xpi` for permanent install (see above) |
