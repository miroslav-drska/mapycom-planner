/*
 * Pure helpers for reading Google Maps' web-app data. No browser APIs, no network.
 * Array positions were mapped against live responses (Dec 2026); every read is defensive
 * because Google can move them without notice.
 */
(function (root) {
  'use strict';

  const GOOGLE = 'https://www.google.com';
  const PHOTO_RE = /^https:\/\/lh\d\.googleusercontent\.com\/(?:p|grass-cs|gps-cs-s|gpms-cs-s|geougc-cs)\/[\w-]+/;
  const REVIEWS_PATH = [175, 9, 0, 0];

  /** Safe nested read: at(obj, 1, 2, 3) → obj[1][2][3] or null. */
  function at(obj, ...path) {
    let cur = obj;
    for (const k of path) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[k];
    }
    return cur === undefined ? null : cur;
  }

  const decodeEntities = (s) => s.replace(/&amp;/g, '&');

  // With a sig parameter Google answers in a binary format instead of JSON; without it, JSON.
  const stripSig = (url) => url.replace(/&sig=[^&]*/, '');

  /** Find the data URL Google Maps preloads in its HTML (place page or search page). */
  function extractDataUrl(html) {
    const place = html.match(/<link href="(\/maps\/preview\/place\?[^"]+)"/);
    if (place) {
      const url = stripSig(decodeEntities(place[1]));
      return GOOGLE + url;
    }
    const search = html.match(/<link href="(\/search\?tbm=map[^"]+)"/);
    if (search) return GOOGLE + stripSig(decodeEntities(search[1]));
    return null;
  }

  /** Parse a `)]}'`-guarded response into an array of raw place arrays. */
  function parseResponse(text) {
    let body = text.slice(text.indexOf('\n') + 1).trim();
    body = body.replace(/\/\*""\*\/\s*$/, '');
    const found = [];
    const seen = new Set();
    // Google nests places differently per response type (d[6], d[0][1][i][14], d[64][i][1], …),
    // so find them by shape: name string at [11] and a "0x…:0x…" feature id at [10].
    (function walk(node) {
      if (!Array.isArray(node)) return;
      if (isPlace(node)) {
        if (!seen.has(node[10])) { seen.add(node[10]); found.push(node); }
        return;
      }
      node.forEach(walk);
    })(JSON.parse(body));
    return found;
  }

  const FID_RE = /^0x[0-9a-f]+:0x[0-9a-f]+$/i;
  const isPlace = (n) => n.length > 80 && typeof n[11] === 'string' && typeof n[10] === 'string' && FID_RE.test(n[10]);

  const stripSize = (url) => url.replace(/=[^/]*$/, '');

  const isForeignFid = (v, ownFid) => typeof v === 'string' && v !== ownFid && FID_RE.test(v);

  /** Collect photo URLs in document order; skips sub-arrays that belong to another place (foreign fid). */
  function collectPhotos(node, inReview, out, seen, ownFid) {
    if (Array.isArray(node)) {
      if (ownFid && node.some((v) => isForeignFid(v, ownFid) || (Array.isArray(v) && isForeignFid(v[0], ownFid)))) return;
      for (const child of node) collectPhotos(child, inReview, out, seen, ownFid);
    } else if (typeof node === 'string') {
      const m = node.match(PHOTO_RE);
      if (m && !seen.has(m[0])) {
        seen.add(m[0]);
        out.push({ url: m[0], source: inReview ? 'review' : 'place' });
      }
    }
  }

  function normalizeReview(entry) {
    const r = at(entry, 0);
    const photos = [];
    collectPhotos(at(r, 2, 2), true, photos, new Set());
    return {
      author: at(r, 1, 4, 5, 0) || '',
      avatar: at(r, 1, 4, 5, 1) || null,
      when: at(r, 1, 6) || '',
      rating: Number(at(r, 2, 0, 0)) || null,
      text: at(r, 2, 15, 0, 0) || '',
      photos: photos.map((p) => p.url),
    };
  }

  function normalizePlace(p) {
    const name = at(p, 11) || '';
    const placeId = at(p, 78);
    const lat = at(p, 9, 2);
    const lng = at(p, 9, 3);
    const photos = [];
    const seen = new Set();
    const fid = at(p, 10);
    p.forEach((v, i) => { if (i !== REVIEWS_PATH[0]) collectPhotos(v, false, photos, seen, fid); });
    collectPhotos(at(p, ...REVIEWS_PATH), true, photos, seen);
    const reviewsRaw = at(p, ...REVIEWS_PATH);
    let mapsUrl;
    if (placeId) {
      mapsUrl = `${GOOGLE}/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(placeId)}`;
    } else {
      mapsUrl = `${GOOGLE}/maps/search/${encodeURIComponent(name)}` + (lat != null ? `/@${lat},${lng},17z` : '');
    }
    return {
      name,
      category: at(p, 13, 0),
      rating: typeof at(p, 4, 7) === 'number' ? at(p, 4, 7) : null,
      ratingCount: typeof at(p, 4, 8) === 'number' ? at(p, 4, 8) : null,
      address: at(p, 39) || at(p, 18) || '',
      lat: typeof lat === 'number' ? lat : null,
      lng: typeof lng === 'number' ? lng : null,
      placeId: placeId || null,
      website: typeof at(p, 7, 0) === 'string' ? at(p, 7, 0) : null,
      phone: at(p, 178, 0, 3) ? String(at(p, 178, 0, 3)).replace(/\D/g, '') || null : null,
      fid: at(p, 10),
      mapsUrl,
      photos,
      reviews: Array.isArray(reviewsRaw) ? reviewsRaw.map(normalizeReview).filter((r) => r.author || r.text) : [],
    };
  }

  /** Registrable-ish host: lowercase, no www., no path or tracking params; '' if not a URL. */
  function hostOf(url) {
    try { return new URL(String(url)).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
  }

  /** Last 9 digits of a phone number, so +420 224 372 423 equals 224372423. */
  function phoneKey(s) { return String(s || '').replace(/\D/g, '').slice(-9); }

  const tokens = (s) => new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean));

  function nameSimilarity(a, b) {
    const A = tokens(a), B = tokens(b);
    if (!A.size || !B.size) return 0;
    let common = 0;
    A.forEach((t) => { if (B.has(t)) common++; });
    return common / (A.size + B.size - common);
  }

  /** mapy.com decorates names: "Sněžka (1603 m)", "… (PRG)", "Praha hlavní nádraží ♿". */
  function cleanName(name) {
    const raw = String(name || '').trim();
    const cleaned = raw.replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}\s.,'’&–-]/gu, ' ').replace(/\s+/g, ' ').trim();
    return cleaned || raw;
  }

  function distanceKm(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }

  // ---------- matching a Google result to the mapy.com place ----------
  // Better nothing than a wrong place. A Google candidate is the mapy.com place when it is near the
  // mapy.com point (how near depends on the place's size) and either
  //   - its name has the words that name the place (in English, the local language or Czech), or
  //   - it is at the same street address, or
  //   - it is the one place Google found right on the point (≤ 50 m, nothing else nearby).

  const STOP = new Set(['sv', 'sva', 'svate', 'svateho', 'svaty', 'svata', 'svatej', 'st', 'saint', 'and', 'the', 'of',
    'na', 'nad', 'pod', 've', 'do', 'ze', 'pri', 'der', 'die', 'das', 'am', 'im', 'an', 'bei', 'von', 'zum', 'zur', 'in',
    'at', 'on', 'au', 'de', 'la', 'le', 'du', 'des', 'di', 'del', 'und', 'et']);
  /** Words that say what kind of place it is, not which one (English, German, Czech). */
  const GENERIC = new Set(`
    church chapel cathedral basilica abbey monastery convent friary castle palace chateau fortress fort tower
    lookout observation viewpoint museum gallery theatre theater opera hall hotel hostel inn guesthouse
    restaurant cafe coffee bar pub bistro brewery winery station airport park garden gardens square street
    bridge gate monument memorial statue fountain lake pond reservoir river mountain hill peak cave zoo
    school university hospital pharmacy shop store market stadium arena pool spa beach center centre house
    building ruins ruin cemetery
    kirche kapelle dom munster kloster stift abtei burg schloss festung turm aussichtsturm aussichtswarte
    museum galerie theater hotel gasthof gasthaus pension wirtshaus cafe konditorei brauerei bahnhof
    hauptbahnhof flughafen park garten platz strasse brucke tor denkmal brunnen see teich berg hohle schule
    universitat apotheke stadion bad haus friedhof
    kostel kaple chram katedrala bazilika klaster opatstvi hrad zamek zricenina pevnost tvrz vez rozhledna
    vyhlidka muzeum galerie divadlo hotel penzion restaurace hostinec hospoda kavarna cukrarna pivovar
    nadrazi stanice letiste zahrada namesti ulice most brana pomnik socha kasna jezero rybnik nadrz reka hora
    vrch kopec jeskyne skola univerzita nemocnice lekarna obchod trh stadion koupaliste dum budova hrbitov
  `.trim().split(/\s+/));
  const AREA = /park|reserv|rezerv|chko|chráněn|jezero|nádrž|plocha|rybník|přehrad|letiště|obec|město|městys|vesnic|osada|ostrov|řeka|údolí|pohoří|les\b|oblast|region|kraj|areál|airport|lake|reservoir|pond|body of water|village|town|city|island|river|valley|forest|area|range|flughafen|see\b|teich|dorf|stadt|insel|fluss|tal\b|gebirge|wald/i;
  const MOUNTAIN = /hora|vrch|kopec|štít|mountain|peak|summit|hill|berg|gipfel/i;

  const words = (s) => [...tokens(s)].filter((t) => t.length > 1 && !STOP.has(t));
  const commonPrefix = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  /**
   * Same word, allowing endings and compounds: kleť ~ kleti, pražský ~ pražského, mirabell ~ mirabellgarten
   * (not mikuláše ~ mikulov, hrad ~ hradčany).
   */
  function sameWord(a, b) {
    if (a === b) return true;
    const short = Math.min(a.length, b.length);
    if (short < 4) return false;
    const p = commonPrefix(a, b);
    if (Math.abs(a.length - b.length) <= 3 && p >= Math.max(4, short - 1)) return true;
    return short >= 6 && p === short; // German compound: the whole shorter word starts the longer one
  }

  /** The names to compare with: a typed search, or the English, local and Czech names. */
  function labelsOf(target) {
    if (target.query) return [target.query];
    if (target.unnamed) return [];
    return [target.title, target.local, target.cs].filter(Boolean).map(cleanName);
  }

  /** Words of a name that say which place it is ("Hohensalzburg Fortress" → hohensalzburg). */
  function nameWords(label, target) {
    const kind = words(target.type);
    return words(label).filter((w) => !GENERIC.has(w) && !kind.some((k) => sameWord(w, k)));
  }

  /**
   * Share of a name's words found in the candidate's name, best over all names (0..1).
   * plain: the best name is made only of kind-of-place words ("Nádraží", a street) — then only an exact
   * name close by counts (see matchPlace).
   */
  function nameEvidence(target, candidateName) {
    const theirs = words(candidateName);
    let best = { share: 0, plain: false };
    for (const label of labelsOf(target)) {
      let need = nameWords(label, target);
      const plain = !need.length;
      if (plain) need = words(label);
      if (!need.length) continue;
      const share = need.filter((w) => theirs.some((t) => sameWord(w, t))).length / need.length;
      if (share > best.share || (share === best.share && best.plain && !plain)) best = { share, plain };
    }
    return best;
  }

  /** Does the candidate's Google category share a word with mapy.com's kind of place? */
  const sameKind = (target, category) => {
    const kind = words(target.type);
    return words(category).some((w) => kind.some((k) => sameWord(w, k)));
  };

  const streetKey = (s) => String(s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/strasse\b/g, 'str').replace(/[^a-z0-9]+/g, ' ').trim();

  /** Does Google's address have mapy.com's street and house number ("Mirabellplatz 4, 5020 Salzburg")? */
  function sameAddress(target, address) {
    if (!target.street || !target.houseNumber || !address) return false;
    const a = ` ${streetKey(address)} `;
    const street = streetKey(target.street);
    const num = streetKey(target.houseNumber).split(' ')[0];
    return !!street && !!num && a.includes(` ${street} `) && new RegExp(` ${street} ${num}(?: |[a-z] )`).test(a);
  }

  /** How far (km) Google's pin may be from the mapy.com point for this place. */
  function matchRadiusKm(target) {
    let r;
    if (target.unnamed) r = 0.3;
    else if (target.sizeKm > 0.5) r = Math.min(50, 0.3 + 0.75 * target.sizeKm);
    else if (AREA.test(target.type || '')) r = target.sizeKm > 0 ? 3 : 30; // no outline known: be generous
    else if (MOUNTAIN.test(target.type || '')) r = 2;
    else r = 1;
    return target.query ? Math.max(r, 5) : r;
  }

  /** Google Maps search page for a query around a point, at a map zoom (no point: plain search). */
  function searchUrl(query, lat, lng, lang, zoom = 17) {
    const at = Number.isFinite(lat) && Number.isFinite(lng) ? `/@${lat},${lng},${zoom}z` : '';
    return `${GOOGLE}/maps/search/${encodeURIComponent(query)}${at}?hl=${encodeURIComponent(lang)}`;
  }

  /**
   * What the extension knows about the place, from mapy.com's English and Czech details (lib/mapy.js):
   * { title, local, cs, type, unnamed, lat, lng, sizeKm, street, houseNumber }.
   */
  function targetFrom(en, cs) {
    const same = (a, b) => [...tokens(a)].join(' ') === [...tokens(b)].join(' ');
    return {
      title: en.title,
      local: en.local && !same(en.local, en.title) ? en.local : '',
      cs: cs && cs.title && !same(cs.title, en.title) && !same(cs.title, en.local) ? cs.title : '',
      type: en.type,
      unnamed: en.unnamed,
      lat: en.lat,
      lng: en.lng,
      sizeKm: en.sizeKm || 0,
      street: en.street || '',
      houseNumber: en.houseNumber || '',
      websites: en.websites || [],
      phones: en.phones || [],
      city: en.city || '',
      aliases: en.aliases || [],
    };
  }

  /**
   * What to search Google Maps (in English) for, in order, at most 4: [{ q, zoom }].
   * 1. title + city (the title alone when it names the city), 2. the local name, 3. the street address,
   * 4. the kind of place zoomed right in at the point (finds what Google calls it, whatever the name).
   * An unnamed place gets only 4; a typed search is used alone.
   */
  function lookupQueries(target) {
    if (target.query) return [{ q: String(target.query).trim(), zoom: 17 }];
    const kind = { q: String(target.type || '').trim() || 'point of interest', zoom: 20 };
    if (target.unnamed) return [kind];
    const city = String(target.city || '').trim();
    const withCity = (s) => {
      if (!city) return s;
      const have = tokens(s);
      return [...tokens(city)].every((t) => have.has(t)) ? s : `${s}, ${city}`;
    };
    const title = target.title ? cleanName(target.title) : '';
    const local = target.local ? cleanName(target.local) : '';
    const out = [];
    const add = (q, zoom) => { if (q && !out.some((x) => x.q === q)) out.push({ q, zoom }); };
    add(title && withCity(title), 17);
    if (local !== title) add(local, 17);
    if (target.street && target.houseNumber) add(city ? `${target.street} ${target.houseNumber}, ${city}` : `${target.street} ${target.houseNumber}`, 19);
    add(kind.q, kind.zoom);
    return out.slice(0, 4);
  }

  /**
   * Good enough to stop searching? A match by name close to the point; otherwise the next query may
   * find something better (the first search for "Kleť" finds the peak 0.8 km away, the second the tower).
   */
  const settled = (match, target) => !!match && (match.how === 'name' || match.how === 'resolved')
    && match.distanceKm <= Math.max(0.15, 0.1 * matchRadiusKm(target));

  /** The best of several matches (one per query). */
  const bestMatch = (matches) => matches.filter(Boolean).sort((a, b) => b.score - a.score)[0] || null;

  /**
   * The candidate that is the mapy.com place, or null.
   * target: see targetFrom (+ query when the user typed a search) → { place, distanceKm, how, score } | null
   * how: 'name' | 'resolved' (Google's only answer, close by) | 'address' | 'point' (alone on the spot)
   */
  function matchPlace(places, target) {
    if (!Number.isFinite(target.lat) || !Number.isFinite(target.lng)) return null;
    const radius = matchRadiusKm(target);
    const label = labelsOf(target)[0] || target.type || '';
    const near = places
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((place) => ({ place, d: distanceKm(target.lat, target.lng, place.lat, place.lng) }))
      .filter((c) => c.d <= radius)
      .sort((a, b) => a.d - b.d);
    const atAddress = near.filter((c) => sameAddress(target, c.place.address));
    let best = null, bestScore = -Infinity;
    const consider = (c, score, how) => {
      if (score > bestScore) { best = { place: c.place, distanceKm: c.d, how, score }; bestScore = score; }
    };
    // Google opened one place for the name instead of a list: it resolved the name itself
    // ("Wiener Riesenrad" → "Viennese Giant Ferris Wheel"). Trusted when it is close by.
    if (places.length === 1 && near.length === 1 && !target.unnamed && !target.query
      && near[0].d <= Math.max(0.15, 0.3 * radius)) {
      consider(near[0], 8 + (sameKind(target, near[0].place.category) ? 0.3 : 0) - near[0].d, 'resolved');
    }
    for (const c of near) {
      const { share, plain } = nameEvidence(target, c.place.name);
      const sim = nameSimilarity(c.place.name, label);
      const kind = sameKind(target, c.place.category) ? 0.3 : 0;
      // Close by, half the words will do ("… Pražský hrad – Zlatá ulička" ≠ "Pražské Jezulátko");
      // over a wide radius all of them must be there (the airport ≠ a parish "… Václava … Praha").
      // Distance weighs more than wording: "Parking Sky Walk" 1 km away ≠ "Stezka v oblacích" on the spot.
      const named = plain ? share === 1 && c.d <= 0.3 : share >= (radius > 1.5 ? 1 : 0.5);
      if (named) consider(c, 10 + share + 0.5 * sim + kind - (2 * c.d) / radius, 'name');
      else if (!target.unnamed && c.d <= 0.2 && atAddress.length === 1 && atAddress[0] === c) consider(c, 5 + kind - c.d, 'address');
    }
    // Right on the point and alone there: Google's own answer to the place's name, just translated
    // differently ("Great Festival House" for "Großes Festspielhaus").
    if (!best && !target.unnamed && !target.query && near.length && near[0].d <= 0.05 && (near.length === 1 || near[1].d > 0.15)) {
      consider(near[0], 0, 'point');
    }
    return best;
  }

  /**
   * Entries in a multi-result search list are slim (≈1 photo, no reviews). For those, the URL of
   * the place's own page, whose preloaded data has the full photo set and reviews; else null.
   */
  function detailsUrl(place, lang) {
    if (place.reviews.length || !place.placeId) return null;
    return `${GOOGLE}/maps/search/?api=1&query=${encodeURIComponent(place.name)}`
      + `&query_place_id=${encodeURIComponent(place.placeId)}&hl=${encodeURIComponent(lang)}`;
  }

  const photoUrl = (base, w, h) => `${stripSize(base)}=w${w}-h${h}-k-no`;

  /** mapy.com shows "50.0918186N, 14.4037506E". */
  function parseMapyCoords(text) {
    const m = String(text || '').match(/(-?\d+(?:\.\d+)?)\s*([NS])\s*,\s*(-?\d+(?:\.\d+)?)\s*([EW])/i);
    if (!m) return null;
    const lat = parseFloat(m[1]) * (/s/i.test(m[2]) ? -1 : 1);
    const lng = parseFloat(m[3]) * (/w/i.test(m[4]) ? -1 : 1);
    return { lat, lng };
  }

  /** Did Google answer with a consent wall or a bot check instead of data? */
  function classifyBlock(finalUrl, status, text) {
    if (/^https:\/\/consent\.google\./.test(finalUrl)) return 'consent';
    if (status === 429 || /\/sorry\//.test(finalUrl) || /unusual traffic/i.test(text || '')) return 'captcha';
    return null;
  }

  // ---------- paginated reviews ----------
  // Endpoint and response layout come from google-maps-review-scraper (MIT, Yasoga Nanayakkarawasam,
  // https://github.com/YasogaN/google-maps-review-scraper). When Google breaks this, check that project.

  const REVIEWS_ENDPOINT = `${GOOGLE}/httpservice/web/PrivateLocalSearchUiDataService/GetLocalBoqProxy?msc=gwsrpc&reqpld=`;
  /** Google's sort orders; a page token only works with the sort it was issued for. */
  const REVIEW_SORT = { relevant: 1, newest: 2, highest: 3, lowest: 4 };
  const nulls = (n) => new Array(n).fill(null);

  /** URL of one page of a place's reviews; token = null for the first page. */
  function reviewsUrl(fid, sort, token, lang) {
    const inner = token
      ? [null, sort, ...nulls(9), [fid], ...nulls(7), token]
      : [null, sort, ...nulls(7), 10, null, [fid]];
    const payload = [null, [...nulls(9), inner]];
    return `${REVIEWS_ENDPOINT}${encodeURIComponent(JSON.stringify(payload))}&hl=${encodeURIComponent(lang)}`;
  }

  const lastIndex = (arr, pred) => { for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i; return -1; };

  function reviewText(r, googleIdx) {
    // A Q&A block ("When did you visit?" …) follows the text: [lang, fullText, shortText, qa…].
    const qa = lastIndex(r.slice(6, googleIdx), (el) => typeof at(el, 0, 0, 0) === 'string');
    if (qa !== -1) {
      const off = qa + 6;
      const text = typeof r[off - 3] === 'string' ? r[off - 3] : r[off - 2];
      if (typeof text === 'string') return text;
    }
    for (let i = 6; i < googleIdx; i++) {
      if (typeof r[i] === 'string' && r[i].length > 5 && !r[i].startsWith('http')) return r[i];
    }
    return '';
  }

  function boqReview(r) {
    if (!Array.isArray(r) || r.length < 6) return null;
    const googleIdx = lastIndex(r, (el) => Array.isArray(el) && el[0] === 'Google');
    if (googleIdx === -1) return null;
    const photos = [];
    collectPhotos(r.slice(6, googleIdx), true, photos, new Set());
    const review = {
      id: typeof r[5] === 'string' ? r[5] : '',
      author: at(r, 3, 0) || 'Google user',
      avatar: at(r, 3, 1) || null,
      when: at(r, 2, 0) || '',
      rating: typeof r[1] === 'number' ? r[1] : null,
      text: reviewText(r, googleIdx),
      photos: photos.map((p) => p.url),
    };
    // Callers dedupe by id; never let a moved id field collapse all reviews into one.
    if (!review.id) review.id = `${review.author}|${at(r, 3, 2) || ''}|${at(r, 2, 2) || review.when}|${review.text.slice(0, 40)}`;
    return review;
  }

  /** One page of the reviews endpoint → { reviews, nextToken } (nextToken null on the last page). */
  function parseReviewsPage(text) {
    const body = text.slice(text.indexOf(")]}'") + 4);
    const node = at(JSON.parse(body), 1, 10);
    const raw = at(node, 2);
    if (!Array.isArray(raw)) return { reviews: [], nextToken: null };
    const token = at(node, 6);
    return { reviews: raw.map(boqReview).filter(Boolean), nextToken: typeof token === 'string' && token ? token : null };
  }

  root.GParse = {
    at, extractDataUrl, parseResponse, normalizePlace, hostOf, phoneKey, matchPlace, matchRadiusKm, lookupQueries, settled, bestMatch, searchUrl, targetFrom, detailsUrl, photoUrl, parseMapyCoords, classifyBlock,
    nameSimilarity, cleanName, distanceKm, reviewsUrl, parseReviewsPage, REVIEW_SORT,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
