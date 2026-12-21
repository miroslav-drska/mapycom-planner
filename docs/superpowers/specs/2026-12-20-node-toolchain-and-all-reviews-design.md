# Node toolchain + all Google reviews — design (follow-up)

## Intent
The user allowed installing Node.js "if it makes the project cleaner and more reliable" and asked whether
a popular scraping library should replace the DIY Google logic.

## Decisions
- **Node.js (Homebrew `node`, v26)** becomes the only toolchain. `web-ext` (Mozilla's official CLI)
  for lint / run / build / sign (signing gives a permanently installable `.xpi`). Unit tests on
  `node:test`; the E2E driver is ported from Python to JS using Node's built-in `WebSocket` (WebDriver BiDi).
  Python test files are removed. No bundler: the extension stays plain JS loaded as-is.
- **Library vs DIY**:
  - Paid "pseudo APIs" (SerpApi 250 free searches/month, Apify, Bright Data): rejected — account + key,
    quota, and a third party sees every lookup.
  - `google-maps-review-scraper` (npm, MIT, maintained Oct 2026) can't run in an extension (native
    `impit` HTTP client), but its endpoint is the valuable part:
    `GET https://www.google.com/httpservice/web/PrivateLocalSearchUiDataService/GetLocalBoqProxy?msc=gwsrpc&reqpld=<json>`
    with `reqpld = [null,[null×9,[null,sort,null×7,10,null,[fid]]]]` (first page) or
    `[null,[null×9,[null,sort,null×9,[fid],null×7,token]]]` (next pages). Verified 2026-12-20 with plain
    HTTP: 10 reviews on page 1, 20 on page 2, next token present; sort must match across pages.
    → Port the URL builder and the review parser into `lib/gparse.js` (credited, linked as the upstream to
    watch when Google changes things). Keep our own place search (the library has none).
- **UX gained**: Reviews tab loads Google's paginated reviews (sort: Most relevant / Newest / Highest /
  Lowest, "Load more"), shows owner responses; photos from loaded reviews join the Photos tab, which gets
  "Load more photos" (fetches the next review page). Falls back to the ~5 embedded reviews if the endpoint fails.

## Constraints kept
Same throttle (≥1.5 s), timeouts, consent/captcha handling. Review pages are cached in memory only.
