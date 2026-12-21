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
      mapsUrl = `${GOOGLE}/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(placeId)}&hl=en`;
    } else {
      mapsUrl = `${GOOGLE}/maps/search/${encodeURIComponent(name)}` + (lat != null ? `/@${lat},${lng},17z` : '') + '?hl=en';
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

  /**
   * Registrable-ish host: lowercase, no www., no path or tracking params; '' if not a URL.
   * mapy.com sometimes gives a bare "example.com/page": read as https.
   */
  function hostOf(url) {
    const u = toUrl(url);
    return u ? u.hostname.toLowerCase().replace(/^www\./, '') : '';
  }

  function toUrl(url) {
    let s = String(url || '').trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s) && /^[\w-]+(\.[\w-]+)+(?:[/?#:]|$)/.test(s)) s = `https://${s}`;
    try { return new URL(s); } catch { return null; }
  }

  /** The page within the site, lowercase, without a trailing slash or index file ('' for the home page). */
  function pathOf(url) {
    const u = toUrl(url);
    return u ? decodeURIComponent(u.pathname).toLowerCase().replace(/\/(?:index\.\w+)?$/, '') : '';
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
  // mapy.com point (how near depends on the place's size), its name does not say it is another kind of place
  // or something inside the place ("Café Sacher" in Hotel Sacher), and either
  //   - it has the place's website or phone (unless other candidates share them), or
  //   - its name has the words that name the place (English, local, Czech names and aliases; not the city), or
  //   - it is Google's single answer to the name, close by, or
  //   - it is at the same street address and of the same kind, or
  //   - it is the one place Google found right on the point (≤ 50 m, nothing else nearby), sharing a name word, or
  //   - for a place mapy.com names only by its kind, it is the one pin on the point named by that kind (+ city).
  // Address and point searches find neighbours, so their results need the whole name, a contact or the address.

  const STOP = new Set(['sv', 'sva', 'svate', 'svateho', 'svaty', 'svata', 'svatej', 'st', 'saint', 'and', 'the', 'of',
    'na', 'nad', 'pod', 've', 'do', 'ze', 'pri', 'der', 'die', 'das', 'am', 'im', 'an', 'bei', 'von', 'zum', 'zur', 'in',
    'at', 'on', 'au', 'de', 'la', 'le', 'du', 'des', 'di', 'del', 'und', 'et', 'our']);
  /**
   * Kinds of place, each with the words that say it (English, German, Czech, without accents). A name made
   * of these says what kind of place it is, not which one. A word may say two kinds (an inn eats and sleeps).
   */
  const KINDS = {
    castle: 'castle palace chateau fortress fort palais residence residenz rezidence schloss burg festung hrad zamek pevnost tvrz',
    church: 'church chapel cathedral basilica shrine parish kirche kapelle dom munster kostel kaple chram katedrala bazilika farni farnost',
    abbey: 'abbey monastery convent friary kloster stift abtei klaster opatstvi',
    lookout: 'lookout observation viewpoint view aussichtsturm aussichtswarte aussicht aussichtspunkt blick rozhledna vyhlidka',
    tower: 'tower turm aussichtsturm aussichtswarte vez rozhledna',
    museum: 'museum gallery galerie muzeum',
    stage: 'theatre theater opera hall saal divadlo',
    cinema: 'cinema kino',
    hotel: 'hotel hostel inn guesthouse gasthof gasthaus pension penzion',
    food: 'restaurant cafe coffee bar pub bistro brewery winery inn konditorei brauerei wirtshaus gasthof gasthaus kaffee restaurace hostinec hospoda kavarna cukrarna pivovar',
    station: 'station airport terminal stop tram subway metro bahnhof hauptbahnhof flughafen nadrazi stanice letiste',
    garden: 'park garden gardens garten zahrada',
    street: 'square street lane platz strasse gasse namesti ulice',
    bridge: 'bridge brucke steg most',
    gate: 'gate tor brana',
    monument: 'monument memorial statue sculpture fountain shrine denkmal brunnen pomnik socha kasna',
    water: 'lake pond reservoir river see teich jezero rybnik nadrz reka',
    mountain: 'mountain hill peak berg hora vrch kopec',
    cave: 'cave hohle jeskyne',
    zoo: 'zoo',
    school: 'school university schule universitat skola univerzita',
    care: 'hospital pharmacy apotheke nemocnice lekarna',
    shop: 'shop store market obchod trh',
    stadium: 'stadium arena stadion',
    bath: 'pool spa beach bad koupaliste',
    house: 'house haus dum budova',
    ruin: 'ruins ruin zricenina',
    cemetery: 'cemetery friedhof hrbitov',
  };
  const KIND_OF = new Map();
  for (const [kind, list] of Object.entries(KINDS)) {
    for (const w of list.split(' ')) KIND_OF.set(w, [...(KIND_OF.get(w) || []), kind]);
  }
  /** Words that end German compounds with the kind of place: Andräkirche, Mirabellgarten, Mozartplatz, Figurenbildstock. */
  const KIND_ENDINGS = 'kirche kapelle garten platz strasse gasse haus turm theater kino cafe brucke steg brunnen bahnhof museum saal kloster schloss'
    .split(' ').map((e) => [e, KIND_OF.get(e)]).concat([['bildstock', ['monument', 'church']]]);
  /** Words that say what kind of place it is, not which one; also "main" and "old town". */
  const GENERIC = new Set([...KIND_OF.keys(), ...'main central hlavni zentral altstadt place misto building center centre'.split(' ')]);
  /** Kinds of place that hold other places (a palace's fountains, a castle's lime trees). */
  const COMPLEX = new Set(['castle', 'abbey', 'garden', 'zoo', 'cemetery', 'station', 'school', 'care']
    .flatMap((k) => KINDS[k].split(' ')));
  /** The kinds of place a name or a Google category says ("Café Sacher" → food, "Andräkirche" → church). */
  function kindsOf(text, city = []) {
    const out = new Set();
    for (const w of words(text)) {
      if (hasWord(city, w, false)) continue;
      for (const k of KIND_OF.get(w) || []) out.add(k);
      if (!KIND_OF.has(w)) {
        for (const [g, ks] of KIND_OF) { // kostela, restaurants, vyhlídkové
          const p = commonPrefix(w, g);
          if (g.length >= 4 && w.length - g.length <= 2 && (p === g.length || (g.length >= 6 && p >= g.length - 1))) ks.forEach((k) => out.add(k));
        }
      }
      for (const [e, ks] of KIND_ENDINGS) if (w.length >= e.length + 3 && w.endsWith(e)) ks.forEach((k) => out.add(k));
    }
    return out;
  }
  const overlaps = (a, b) => [...a].some((k) => b.has(k));
  /** Both say a kind of place and the kinds differ: "Café Sacher" is not "Hotel Sacher". */
  const otherKind = (theirs, ours) => theirs.size > 0 && ours.size > 0 && !overlaps(theirs, ours);
  /** What a kind of place often has too, under the same name ("Jalta Hotel & Restaurant", "Paris Hotel & Spa"). */
  const ADD_ONS = { hotel: ['food', 'bath'] };
  /**
   * It says a kind of place ours is not: a part or a business of it ("Schloss Hellbrunn Garten", "THECASTLE").
   * Add-ons count only next to our own kind: "Paris Hotel & Spa" is the hotel, "Café Sacher" is not.
   */
  function moreKinds(theirs, ours) {
    const extra = [...theirs].filter((k) => !ours.has(k));
    if (!ours.size || !extra.length) return false;
    return !(overlaps(theirs, ours) && extra.every((k) => [...ours].some((o) => (ADD_ONS[o] || []).includes(k))));
  }

  /** "in", "im", "v", "u", "at", "bei": "Orangerie im Mirabellgarten", "Lanová dráha v Zoo Praha". */
  const LOCATIVE = new Set(['in', 'im', 'v', 've', 'u', 'at', 'bei', 'inside']);
  /** Something located in the mapy.com place, named "<its own name> in <our name>". */
  function locatedIn(labels, candidateName) {
    if (labels.some((l) => [...tokens(l)].some((t) => LOCATIVE.has(t)))) return false;
    const toks = [...tokens(candidateName)];
    const i = toks.findIndex((t) => LOCATIVE.has(t));
    if (i <= 0) return false;
    const mine = labels.flatMap(words);
    const own = (list) => list.filter((t) => t.length > 1 && !STOP.has(t));
    const before = own(toks.slice(0, i)), after = own(toks.slice(i + 1));
    return before.length > 0 && !before.some((t) => hasWord(mine, t)) && after.some((t) => hasWord(mine, t));
  }

  const AREA = /park|reserv|rezerv|chko|chráněn|jezero|nádrž|plocha|rybník|přehrad|letiště|obec|město|městys|vesnic|osada|ostrov|řeka|údolí|pohoří|les\b|oblast|region|kraj|areál|airport|lake|reservoir|pond|body of water|village|town|city|island|river|valley|forest|area|range|flughafen|see\b|teich|dorf|stadt|insel|fluss|tal\b|gebirge|wald/i;
  const MOUNTAIN = /hora|vrch|kopec|štít|mountain|peak|summit|hill|berg|gipfel/i;

  const words = (s) => [...tokens(s)].filter((t) => t.length > 1 && !STOP.has(t));
  const commonPrefix = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  /**
   * Same word, allowing endings and (unless compound = false) compounds: kleť ~ kleti, pražský ~ pražského,
   * mirabell ~ mirabellgarten (not mikuláše ~ mikulov, hrad ~ hradčany).
   */
  function sameWord(a, b, compound = true) {
    if (a === b) return true;
    const short = Math.min(a.length, b.length);
    if (short < 4) return false;
    const p = commonPrefix(a, b);
    if (Math.abs(a.length - b.length) <= 3 && p >= Math.max(4, short - 1)) return true;
    return compound && short >= 6 && p === short; // German compound: the whole shorter word starts the longer one
  }
  const hasWord = (list, w, compound) => list.some((x) => sameWord(w, x, compound));

  /** The names to compare with: a typed search, or the English, local and Czech names and mapy.com's aliases. */
  function labelsOf(target) {
    if (target.query) return [target.query];
    if (target.unnamed) return [];
    const out = [];
    for (const name of [target.title, target.local, target.cs, ...(target.aliases || [])].filter(Boolean)) {
      const label = cleanName(name);
      if (!out.some((x) => words(x).join(' ') === words(label).join(' '))) out.push(label);
    }
    return out;
  }

  /**
   * Words of a name that say which place it is ("Hohensalzburg Fortress" → hohensalzburg): not the kind of
   * place, not the city ("Hotel Sacher Salzburg" → sacher, "Nádraží" → plain). A name that is only the
   * city's name ("Hallstatt") keeps it, flagged cityOnly. A name that is the city and the kind of place
   * ("Prague Castle", "Salzburg Cathedral") needs all its words, flagged cityKind.
   * city: the city's words — mapy.com's (English) city and the localities in Google's addresses ("1020 Wien").
   */
  function nameWords(label, target, city) {
    const kind = words(target.type);
    const all = words(label);
    const own = all.filter((w) => !GENERIC.has(w) && !hasWord(kind, w));
    const which = own.filter((w) => !hasWord(city, w));
    const cityOnly = !which.length && own.length === all.length;
    const cityKind = !which.length && own.length > 0 && !cityOnly;
    return { need: cityOnly ? own : cityKind ? all : which, cityOnly, cityKind };
  }

  /** The city's words: mapy.com's city and the place names after a postcode in Google's addresses ("5020 Salzburg"). */
  function cityWords(target, places) {
    const out = words(target.city);
    for (const p of places) {
      const m = String(p.address || '').match(/(?:^|[\s,])(?:\d{4,5}|\d{3} \d{2}) (\p{L}+)/u);
      if (m) out.push(...words(m[1]));
    }
    return [...new Set(out)];
  }

  /**
   * Share of a name's words found in the candidate's name, best over all names (0..1).
   * plain: the best name is made only of kind-of-place words ("Nádraží", a street) — then only an exact
   * name close by counts (see matchPlace).
   * whole: the best name is the city and the kind of place ("Prague Castle") — then all of it, and no word
   * of the candidate's own, over the usual radius.
   * extra: the candidate has a distinctive word none of the names has ("Aycanicook Altstadt").
   * strict (results of an address or point search, not of a name search): only whole words — no compounds,
   * no street-name words ("Mirabellplatz 4" ≠ Mirabell) — and only names that are more than a kind of place
   * or the city (everything around the point is called "… Hallstatt").
   * A compound that ends in another kind of place is another place: "Mozartplatz" (a square) does not name
   * "Café Mozart". ours: the mapy.com place's kinds (see kindsOf).
   */
  function nameEvidence(target, candidateName, { strict = false, city = words(target.city), ours = new Set() } = {}) {
    const theirs = words(candidateName).filter((t) => !otherKind(kindsOf(t), ours) || KIND_OF.has(t));
    const street = strict ? words(target.street) : [];
    const labels = labelsOf(target);
    let best = { share: 0, plain: false, whole: false };
    for (const label of labels) {
      let { need, cityOnly, cityKind } = nameWords(label, target, city);
      need = need.filter((w) => !hasWord(street, w, false));
      const plain = !need.length;
      if (strict && (plain || cityOnly || cityKind)) continue;
      if (plain) need = words(label);
      if (!need.length) continue;
      const share = need.filter((w) => hasWord(theirs, w, !strict)).length / need.length;
      const whole = cityKind && !plain;
      if (share > best.share || (share === best.share && (best.plain || best.whole) && !plain && !whole)) best = { share, plain, whole };
    }
    const mine = labels.flatMap(words);
    const extra = words(candidateName).some((t) => !GENERIC.has(t) && !hasWord(city, t, false) && !hasWord(mine, t));
    return { ...best, extra };
  }

  /**
   * Another place named after part of the name: the candidate's distinctive words are all in the mapy.com
   * name, the mapy.com name has more, and the candidate adds a kind of place the mapy.com place is not
   * ("Schloss Freisaal" for "Linden in Freisaal", "Hellbrunn Palace" for "Wasserspiele Hellbrunn").
   * complexOnly: count only kinds that hold other places (a "Nepomuk Statue" on the very spot of a
   * Nepomuk shrine is the shrine; Hellbrunn Palace's pin by its fountains is not the fountains).
   */
  function namesOtherPlace(target, candidateName, city = words(target.city), complexOnly = false) {
    const labels = labelsOf(target);
    if (!labels.length) return false;
    const mine = labels.flatMap(words);
    const theirs = words(candidateName);
    const which = theirs.filter((w) => !GENERIC.has(w) && !hasWord(city, w));
    if (!which.length || !which.every((w) => hasWord(mine, w))) return false;
    const kind = [...mine, ...words(target.type)];
    return theirs.some((w) => (complexOnly ? COMPLEX : GENERIC).has(w) && !hasWord(kind, w));
  }

  /**
   * "Mirabellplatz 4", "Südtiroler Pl. 1", "22" without a category (or "Building"), or a name that is the start
   * of its own address ("Aviatická 1017/2" a "Room" at "Aviatická 1017/2, 161 00 Praha 6"): an address, not a place.
   */
  const isBuilding = (category) => /^\s*building\s*$/i.test(category || '');
  function isAddressPin(place) {
    const name = String(place.name || '').trim();
    if (!/^(?:.*\s)?\d+[a-z]?(?:[/-]\d+[a-z]?)?$/i.test(name)) return false;
    return !place.category || isBuilding(place.category) || ` ${streetKey(place.address)}`.startsWith(` ${streetKey(name)}`);
  }

  /** Hosts many unrelated places link to: never evidence (social networks, encyclopedias, booking sites). */
  const GENERIC_HOSTS = ['facebook.com', 'instagram.com', 'wikipedia.org', 'google.com', 'booking.com', 'tripadvisor.com'];
  const genericHost = (h) => GENERIC_HOSTS.some((g) => h === g || h.endsWith(`.${g}`));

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
   * What to search Google Maps (in English) for, in order, at most 4: [{ q, zoom, kind }].
   * kind tells matchPlace what the results are: 'name' (searched by the place's name), 'address',
   * 'point' (whatever is at the point) or 'typed' (the user's own search).
   * 1. title + city (the title alone when it names the city), 2. the local name, 3. the street address,
   * 4. the kind of place zoomed right in at the point (finds what Google calls it, whatever the name).
   * An unnamed place gets only 4 (its website or phone, or a pin on the spot named only by its kind, can
   * match it there: see matchPlace); a typed search is used alone.
   */
  function lookupQueries(target) {
    if (target.query) return [{ q: String(target.query).trim(), zoom: 17, kind: 'typed' }];
    const kind = { q: String(target.type || '').trim() || 'point of interest', zoom: 20, kind: 'point' };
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
    const add = (q, zoom, k) => { if (q && !out.some((x) => x.q === q)) out.push({ q, zoom, kind: k }); };
    add(title && withCity(title), 17, 'name');
    if (local !== title) add(local, 17, 'name');
    if (target.street && target.houseNumber) {
      add(city ? `${target.street} ${target.houseNumber}, ${city}` : `${target.street} ${target.houseNumber}`, 19, 'address');
    }
    add(kind.q, kind.zoom, kind.kind);
    return out.slice(0, 4);
  }

  /**
   * Good enough to stop searching? A match by name, contact or Google's own answer close to the point; otherwise the next query may
   * find something better (the first search for "Kleť" finds the peak 0.8 km away, the second the tower).
   */
  const settled = (match, target) => !!match && ['name', 'resolved', 'contact'].includes(match.how)
    && match.distanceKm <= Math.max(0.15, 0.1 * matchRadiusKm(target));

  /** The best of several matches (one per query). */
  const bestMatch = (matches) => matches.filter(Boolean).sort((a, b) => b.score - a.score)[0] || null;

  /**
   * The candidate that is the mapy.com place, or null.
   * target: see targetFrom (+ query when the user typed a search); kind: which search found the places
   * (see lookupQueries) → { place, distanceKm, how, score } | null
   * how: 'contact' (same website or phone) | 'name' | 'resolved' (Google's only answer to a name search,
   * close by) | 'address' | 'point' (alone on the spot)
   */
  function matchPlace(places, target, kind = target.query ? 'typed' : 'name') {
    if (!Number.isFinite(target.lat) || !Number.isFinite(target.lng)) return null;
    const byName = kind === 'name' || kind === 'typed';
    const radius = matchRadiusKm(target);
    const label = labelsOf(target)[0] || target.type || '';
    const near = places
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !isAddressPin(p))
      .map((place) => ({ place, d: distanceKm(target.lat, target.lng, place.lat, place.lng) }))
      .filter((c) => c.d <= radius)
      .sort((a, b) => a.d - b.d);
    const city = cityWords(target, near.map((c) => c.place));
    const ours = new Set([...kindsOf(labelsOf(target).join(' '), city), ...kindsOf(target.type)]);
    const said = kindsOf(labelsOf(target).join(' '), city); // the kinds the mapy.com names say
    // A candidate whose own name says a kind of place the mapy.com place is not, or that it is in the mapy.com
    // place, is another place, whatever else it shares ("Café Sacher" in Hotel Sacher, "Kirche St. Georg" in
    // the fortress, "Steintheater Hellbrunn", "Schloss Hellbrunn Garten", "Orangerie im Mirabellgarten").
    const evidence = (name, strict = false) => nameEvidence(target, name, { strict, city, ours });
    const other = (name, complexOnly) => moreKinds(kindsOf(name, city), ours) || locatedIn(labelsOf(target), name)
      || (evidence(name).share < 1 && namesOtherPlace(target, name, city, complexOnly));
    const sorted = (c) => overlaps(kindsOf(c.place.category), ours) || sameKind(target, c.place.category);
    const confirms = (c) => {
      const theirs = new Set([...kindsOf(c.place.name, city), ...kindsOf(c.place.category)]);
      return !otherKind(kindsOf(c.place.category), ours) && (!said.size || overlaps(theirs, ours));
    };
    const atAddress = near.filter((c) => !isBuilding(c.place.category) && sameAddress(target, c.place.address));
    const contact = contactProof(places, near, atAddress, target, evidence, byName);
    // Close by, half the words will do ("… Pražský hrad – Zlatá ulička" ≠ "Pražské Jezulátko") unless the
    // candidate has words of its own too ("Hellbrunner Adventzauber" ≠ "Wasserspiele Hellbrunn");
    // over a wide radius all of them must be there (the airport ≠ a parish "… Václava … Praha").
    // Address and point searches bring back neighbours: there the whole name must be there.
    // A weak name (part of it, or only kind words) must not be another kind of place by Google's category
    // ("Salzburg Hauptbahnhof" ≠ the hostel "a&o Salzburg Hauptbahnhof"). A whole name next to words of the
    // candidate's own must also say the kind the mapy.com name says ("Café Mozart" ≠ "Mozart's Birthplace").
    const isNamed = (c, { share, plain, whole, extra }) => {
      if (plain) return share === 1 && c.d <= 0.3 && !otherKind(kindsOf(c.place.category), ours);
      if (whole) return share === 1 && !extra && !otherKind(kindsOf(c.place.category), ours);
      if (share < (radius > 1.5 || !byName ? 1 : 0.5)) return false;
      if (share < 1) return !extra && !otherKind(kindsOf(c.place.category), ours);
      return !extra || confirms(c);
    };
    let best = null, bestScore = -Infinity;
    const consider = (c, score, how) => {
      if (score > bestScore) { best = { place: c.place, distanceKm: c.d, how, score }; bestScore = score; }
    };
    // Google opened one place for the name instead of a list: it resolved the name itself
    // ("Wiener Riesenrad" → "Viennese Giant Ferris Wheel"). Trusted when it is close by.
    if (kind === 'name' && places.length === 1 && near.length === 1 && !target.unnamed && !target.query
      && near[0].d <= Math.max(0.15, 0.3 * radius) && !other(near[0].place.name)) {
      consider(near[0], 8 + (sameKind(target, near[0].place.category) ? 0.3 : 0) - near[0].d, 'resolved');
    }
    for (const c of near) {
      const name = c.place.name;
      const ev = evidence(name, !byName);
      if (locatedIn(labelsOf(target), name) || (evidence(name).share < 1 && namesOtherPlace(target, name, city))) continue;
      const wrongKind = moreKinds(kindsOf(name, city), ours);
      const sim = nameSimilarity(name, label);
      const sorts = sameKind(target, c.place.category) ? 0.3 : 0;
      // The place's own website or phone outweighs the kind words of a name ("Jalta Hotel & Restaurant",
      // "Eska Bakery Shop") when the web page is the same, or a name word is shared ≤ 100 m away; not a church
      // that shares the fortress's website and address ("Kirche St. Georg"), nor "Steintheater Hellbrunn"
      // 0.8 km into the palace grounds.
      const proof = contact.get(c);
      const contactOk = proof && (!wrongKind || proof.page || (c.d <= 0.1 && evidence(name).share > 0));
      // Distance weighs more than wording: "Parking Sky Walk" 1 km away ≠ "Stezka v oblacích" on the spot.
      if (contactOk) consider(c, 12 + sorts - c.d / radius, 'contact');
      else if (wrongKind) continue;
      else if (isNamed(c, ev)) consider(c, 10 + ev.share + 0.5 * sim + sorts - (2 * c.d) / radius, 'name');
      else if (!target.unnamed && c.d <= 0.2 && atAddress.length === 1 && atAddress[0] === c && sorted(c)) {
        consider(c, 5 + sorts - c.d, 'address');
      }
    }
    // Right on the point and alone there, sharing a name word: Google's own answer to the place's name, just
    // worded differently ("Nepomuk Statue" for "Figurenbildstock hl. Johannes Nepomuk").
    if (!best && kind === 'name' && !target.unnamed && !target.query && near.length && near[0].d <= 0.05
      && (near.length === 1 || near[1].d > 0.15) && evidence(near[0].place.name).share > 0
      && !other(near[0].place.name, true)) {
      consider(near[0], 0, 'point');
    }
    // An unnamed place ("Skatepark", its name is only its kind): the one pin right on the point whose name is
    // only that kind and the city ("Skatepark Bad Ischl"), unless Google says it is another kind of place.
    if (!best && kind === 'point' && target.unnamed && !target.query) {
      const kindWords = words(target.type);
      const kindOnly = (c) => {
        const own = words(c.place.name).filter((w) => !hasWord(city, w, false));
        return own.length > 0 && own.every((w) => hasWord(kindWords, w, false));
      };
      const named = near.filter((c) => c.d <= 0.15 && kindOnly(c));
      const c = named[0];
      const theirs = kindsOf(c && c.place.category); // a kind ours is not, even when ours is unknown ("Skatepark")
      if (named.length === 1 && c.d <= Math.max(0.05, Math.min(0.15, target.sizeKm / 2))
        && (!theirs.size || overlaps(theirs, ours))) {
        consider(c, 0, 'point');
      }
    }
    return best;
  }

  /**
   * Candidates that have the mapy.com place's website or phone (a Set of near entries). A website host or
   * phone that two candidates share (a city tourism site, a switchboard) proves nothing — unless only one of
   * them is at the mapy.com street address. A website that is a page deep in a site (salzburg.info/…/mirabell)
   * counts only for that page. A phone also needs a shared name word or ≤ 200 m. In address and point results
   * (neighbours, not answers to the name) a home page — maybe a chain's — needs the address or ≤ 200 m.
   * → Map(near entry → { page }) — page: proven by the same web page (not just the site).
   */
  function contactProof(places, near, atAddress, target, evidence, byName = true) {
    const sites = (target.websites || []).map((u) => ({ host: hostOf(u), path: pathOf(u) }))
      .filter((x) => x.host && !genericHost(x.host));
    const phones = new Set((target.phones || []).map(phoneKey).filter((k) => k.length === 9));
    const proof = new Map();
    if (!sites.length && !phones.size) return proof;
    const home = (path) => !path || /^\/[a-z]{2}(?:[-_][a-z]{2})?$/.test(path); // the home page, maybe in a language
    const hostIn = (p) => hostOf(p.website);
    const phoneIn = (p) => (p.phone ? phoneKey(p.phone) : '');
    const unique = (c, keyOf) => places.filter((p) => keyOf(p) === keyOf(c.place)).length === 1
      || (atAddress.includes(c) && atAddress.filter((x) => keyOf(x.place) === keyOf(c.place)).length === 1);
    for (const c of near) {
      const host = hostIn(c.place);
      const mine = host ? sites.filter((x) => x.host === host) : [];
      const page = mine.some((x) => !home(x.path) && x.path === pathOf(c.place.website));
      const there = atAddress.includes(c);
      const site = (page || (mine.some((x) => home(x.path)) && (byName || there || c.d <= 0.2))) && unique(c, hostIn);
      const phone = phones.has(phoneIn(c.place)) && unique(c, phoneIn)
        && (c.d <= 0.2 || evidence(c.place.name).share > 0);
      if (site || phone) proof.set(c, { page: site && page });
    }
    return proof;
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
