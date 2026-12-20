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

## How it works

No API key. When you click a button, the extension asks Google Maps for the place the same way the
Google Maps website does. It searches for the mapy.com place name at the mapy.com coordinates, then
reads the place data Google Maps preloads for that page.

A Google result is used only if it is the same place:
- its pin is near the mapy.com point: within 1 km for an ordinary place, 2 km for a mountain, 30 km
  for an area (national park, lake, airport, village…), and only 300 m when mapy.com's name is just
  the kind of place ("Rozhledna", an unnamed watchtower);
- and it shares the words that name the place, not just the kind of place ("Hrad **Karlštejn**").
  Close by, half of those words are enough; for the wide areas all of them must be there.

Of the results that pass, the best name match nearest the point wins. If none passes, it tries once
more with the line under the name on mapy.com (the kind of place, or the local name abroad), and
otherwise shows no match. A search you type in the popup is matched against your words, within 5 km. Reviews come page by page from the
endpoint behind the reviews panel in Google Search's local results.
The requests come from your own Firefox with its own headers and cookies; nothing is faked. If you're
signed in to Google, these lookups may show up in your Google Maps / Web & App Activity history, just
like searching Google Maps yourself.

To stay well clear of Google's limits it:
- asks only when you point at or click one of its buttons (never just because you opened a place),
- caches each place for 24 hours (up to 200 places) and review pages in memory for a short while,
- starts separate lookups at least 1.5 s apart, and gives up on a request after 15 s.

To be fast, the requests of one lookup go back to back (like opening the page in Google Maps would),
the lookup starts when your pointer reaches the button, and the first page of reviews is fetched
right after the place is found, so the Reviews tab is usually ready when you switch to it.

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

## Development

Needs Node.js ≥ 22 and Firefox. `npm install` once.

```
extension/                 the add-on itself (plain JS, no build step)
  manifest.json            Firefox MV3, min Firefox 142
  lib/gparse.js            pure parsing/matching helpers (no browser APIs)
  lib/throttle.js          spaces out lookups (one click = one action)
  background.js            Google requests, cache, throttle
  content.js               mapy.com buttons + gallery popup (shadow DOM)
tests/
  unit/                    node:test unit tests for gparse.js against saved Google responses (fixtures/)
  fixtures/golden.json     Google's real answers for 24 mapy.com places, with the right match for each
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
