/*
 * mapy.com side: adds a "Google photos / Google reviews / Google Maps" row to the place panel
 * and shows what Google Maps has for that place in an in-page gallery.
 */
(() => {
  'use strict';
  if (window.__gxLoaded) return;
  window.__gxLoaded = true;

  const G = globalThis.GParse;
  const THUMB = [400, 300];
  const FULL = [1600, 1200];
  const lang = 'en'; // Google is always asked in English, whatever the page or browser language

  // ---------- mapy.com place panel ----------

  function currentPlace() {
    const panel = document.querySelector('.detail2');
    const h1 = panel && (panel.querySelector('.content-title h1') || panel.querySelector('.header h1, h1'));
    const name = h1 && h1.textContent.trim();
    if (!name) return null;
    const text = (sel) => { const e = panel.querySelector(sel); return e ? e.textContent.trim() : ''; };
    const coordsEl = panel.querySelector('.coordinates-para');
    let coords = coordsEl && G.parseMapyCoords(coordsEl.textContent);
    if (!coords) {
      const u = new URL(location.href);
      const lat = parseFloat(u.searchParams.get('y')), lng = parseFloat(u.searchParams.get('x'));
      coords = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : { lat: NaN, lng: NaN };
    }
    // Abroad, mapy.com shows a translated name with the local one under it ("Tour Eiffel"); then the kind of place.
    const local = text('.content-subtitle h2');
    const category = text('.content-typename h2');
    // The place's id on mapy.com: the background asks mapy.com for its English name and exact outline.
    const ref = Mapy.placeRef(location.href);
    return { name, local, category, ref, lat: coords.lat, lng: coords.lng, panel };
  }

  function mapsSearchUrl(p) {
    const at = Number.isFinite(p.lat) ? `/@${p.lat},${p.lng},17z` : '';
    return `https://www.google.com/maps/search/${encodeURIComponent(p.name)}${at}?hl=${lang}`;
  }

  function buildRow() {
    const row = document.createElement('div');
    row.id = 'gx-row';
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;justify-content:center;padding:8px 16px 12px;';
    const btn = (key, label) => {
      const b = document.createElement(key === 'maps' ? 'a' : 'button');
      b.dataset.gx = key;
      b.textContent = label;
      b.style.cssText = 'font:500 13px/1 system-ui,sans-serif;padding:8px 12px;border-radius:16px;border:1px solid #c6d4f4;'
        + 'background:#eef3fd;color:#1a56c4;cursor:pointer;text-decoration:none;white-space:nowrap;';
      return b;
    };
    const photos = btn('photos', '📷 Google photos');
    const reviews = btn('reviews', '★ Google reviews');
    const maps = btn('maps', 'Google Maps ↗');
    maps.target = '_blank';
    maps.rel = 'noopener noreferrer';
    photos.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openModal('photos'); });
    reviews.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openModal('reviews'); });
    maps.addEventListener('click', () => { const p = currentPlace(); if (p) maps.href = row.dataset.gxHref || mapsSearchUrl(p); });
    row.append(photos, reviews, maps);
    return row;
  }

  // ---------- looking the place up as soon as it is opened ----------

  const placeKey = (p) => (p.ref ? `${p.ref.source}:${p.ref.id}` : `${p.name}|${p.lat}|${p.lng}`);
  let rowKey = null;

  /** Ask the background now; the popup's own request later shares this one (or its cached answer). */
  async function lookUpForRow(place, row) {
    const k = placeKey(place);
    if (k === rowKey && row.dataset.gxKey === k) return;
    rowKey = k;
    row.dataset.gxKey = k;
    delete row.dataset.gxHref;
    setRowState(row, 'loading');
    let res;
    try {
      res = await browser.runtime.sendMessage(lookupMessage(place, null, false));
    } catch (e) {
      res = null;
    }
    if (row.dataset.gxKey !== k || !row.isConnected) return; // the user moved on
    if (res && res.error === 'stale') { rowKey = null; return; }
    setRowState(row, res);
  }

  /** Grey out Photos / Reviews when Google has none for this place; show what there is. */
  function setRowState(row, res) {
    const photos = row.querySelector('[data-gx=photos]');
    const reviews = row.querySelector('[data-gx=reviews]');
    const set = (b, on, label, tip) => {
      b.disabled = !on;
      b.style.opacity = on ? '' : '0.45';
      b.style.cursor = on ? 'pointer' : 'default';
      b.textContent = label;
      b.title = tip || '';
    };
    if (res === 'loading') {
      set(photos, true, '📷 Google photos', 'Looking the place up on Google Maps…');
      set(reviews, true, '★ Google reviews', 'Looking the place up on Google Maps…');
      row.dataset.gxState = 'loading';
      return;
    }
    if (res && res.ok) {
      const n = res.place.photos.length;
      const count = res.place.ratingCount != null ? res.place.ratingCount : res.place.reviews.length;
      set(photos, n > 0, '📷 Google photos', n > 0 ? '' : 'Google Maps has no photos of this place');
      set(reviews, count > 0, count > 0 ? `★ Google reviews (${count.toLocaleString()})` : '★ Google reviews',
        count > 0 ? '' : 'Google Maps has no reviews of this place');
      row.dataset.gxState = 'ok';
      // Point the Google Maps link at the matched place, not at a search for mapy.com's name.
      const url = res.place.mapsUrl;
      if (url) { row.dataset.gxHref = url + (/[?&]hl=/.test(url) ? '' : (url.includes('?') ? '&' : '?') + 'hl=en'); row.querySelector('[data-gx=maps]').href = row.dataset.gxHref; }
    } else if (res && (res.error === 'no_match' || res.error === 'not_found')) {
      const tip = 'Not on Google Maps — nothing matching this place at this spot';
      set(photos, false, '📷 Google photos', tip);
      set(reviews, false, '★ Google reviews', tip);
      row.dataset.gxState = 'none';
    } else {
      // Consent, bot check, network trouble: keep the buttons, the popup explains what to do.
      set(photos, true, '📷 Google photos', '');
      set(reviews, true, '★ Google reviews', '');
      row.dataset.gxState = 'error';
    }
  }

  /** query: what the user typed in the popup's search box, or null to look the mapy.com place itself up. */
  function lookupMessage(p, query, fresh) {
    return { type: 'gx-lookup', ref: p.ref, name: p.name, local: p.local, category: p.category, query, lat: p.lat, lng: p.lng, lang, fresh };
  }

  function ensureRow() {
    const place = currentPlace();
    const rows = [...document.querySelectorAll('#gx-row')];
    if (!place) { rows.forEach((r) => r.remove()); return; }
    const header = place.panel.querySelector('.header');
    const actions = header && header.querySelector('.actions');
    const anchorParent = actions ? actions.parentElement : header;
    if (!anchorParent) return;
    let row = rows.find((r) => r.parentElement === anchorParent);
    rows.filter((r) => r !== row).forEach((r) => r.remove());
    if (!row) {
      row = buildRow();
      if (actions) actions.after(row); else anchorParent.append(row);
    }
    const href = (row.dataset.gxKey === placeKey(place) && row.dataset.gxHref) || mapsSearchUrl(place);
    const link = row.querySelector('[data-gx=maps]');
    if (link.href !== href) link.href = href;
    lookUpForRow(place, row);
  }

  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; ensureRow(); });
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  ensureRow();

  // ---------- modal ----------

  const CSS = `
  :host { all: initial; }
  .gx-modal { position: fixed; inset: 0; z-index: 2147483000; background: rgba(15,20,30,.55);
    display: flex; align-items: center; justify-content: center; font: 14px/1.45 system-ui, -apple-system, Segoe UI, sans-serif; color: #1f2328; }
  .gx-modal[hidden] { display: none; }
  .gx-dialog { background: #fff; width: min(980px, 94vw); height: min(760px, 90vh); border-radius: 14px;
    box-shadow: 0 20px 60px rgba(0,0,0,.35); display: flex; flex-direction: column; overflow: hidden; }
  .gx-head { display: flex; align-items: flex-start; gap: 12px; padding: 16px 18px 10px; border-bottom: 1px solid #eceff3; }
  .gx-head-text { flex: 1; min-width: 0; }
  .gx-title { font-size: 18px; font-weight: 650; }
  .gx-sub { color: #5f6773; font-size: 13px; margin-top: 2px; }
  .gx-stars { color: #f4b400; letter-spacing: 1px; }
  .gx-link { color: #1a56c4; text-decoration: none; font-weight: 500; white-space: nowrap; padding-top: 3px; }
  .gx-link:hover { text-decoration: underline; }
  .gx-close { border: 0; background: #f1f3f6; width: 32px; height: 32px; border-radius: 50%; font-size: 20px; line-height: 1; cursor: pointer; color: #333; }
  .gx-bar { display: flex; gap: 12px; align-items: center; padding: 10px 18px; border-bottom: 1px solid #eceff3; flex-wrap: wrap; }
  .gx-tabs { display: flex; gap: 4px; }
  .gx-tabs button { border: 0; background: none; padding: 7px 12px; border-radius: 16px; cursor: pointer; font: inherit; color: #444; }
  .gx-tabs button[aria-selected=true] { background: #e8f0fe; color: #1a56c4; font-weight: 600; }
  .gx-search { margin-left: auto; display: flex; gap: 6px; }
  .gx-search input { font: inherit; padding: 6px 10px; border: 1px solid #d0d5dc; border-radius: 8px; width: 240px; }
  .gx-search button { font: inherit; padding: 6px 12px; border: 1px solid #d0d5dc; border-radius: 8px; background: #f7f8fa; cursor: pointer; }
  .gx-body { flex: 1; overflow: auto; padding: 16px 18px; }
  .gx-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 8px; }
  .gx-grid img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 8px; cursor: zoom-in; background: #eef0f3; display: block; }
  .gx-section { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #6b7380; margin: 14px 0 8px; }
  .gx-section:first-child { margin-top: 0; }
  .gx-review { border-bottom: 1px solid #eceff3; padding: 12px 0; }
  .gx-review-head { display: flex; align-items: center; gap: 10px; }
  .gx-review-head img { width: 36px; height: 36px; border-radius: 50%; }
  .gx-author { font-weight: 600; }
  .gx-when { color: #6b7380; font-size: 12px; }
  .gx-text { margin: 8px 0 0; white-space: pre-line; }
  .gx-rphotos { display: flex; gap: 6px; margin-top: 8px; overflow-x: auto; }
  .gx-rphotos img { height: 84px; border-radius: 6px; cursor: zoom-in; }
  .gx-note { color: #6b7380; font-size: 13px; margin-top: 14px; }
  .gx-rbar { display: flex; justify-content: flex-end; margin-bottom: 4px; }
  .gx-sort { font: inherit; padding: 5px 8px; border: 1px solid #d0d5dc; border-radius: 8px; background: #fff; }
  .gx-more { display: block; margin: 16px auto 0; font: inherit; font-weight: 500; padding: 8px 18px; border-radius: 18px;
    border: 1px solid #c6d4f4; background: #eef3fd; color: #1a56c4; cursor: pointer; }
  .gx-more:disabled { opacity: .6; cursor: progress; }
  .gx-loading, .gx-empty, .gx-error { color: #5f6773; padding: 40px 10px; text-align: center; }
  .gx-error { color: #a1260d; }
  .gx-error a, .gx-note a { color: #1a56c4; }
  .gx-lightbox { position: fixed; inset: 0; background: rgba(0,0,0,.92); display: flex; align-items: center; justify-content: center; z-index: 1; }
  .gx-lightbox[hidden] { display: none; }
  .gx-lightbox img { max-width: 88vw; max-height: 86vh; object-fit: contain; border-radius: 4px; }
  .gx-lightbox button { position: absolute; border: 0; background: rgba(255,255,255,.12); color: #fff; cursor: pointer; border-radius: 50%; width: 48px; height: 48px; font-size: 26px; }
  .gx-lightbox button:hover { background: rgba(255,255,255,.25); }
  .gx-prev { left: 2vw; } .gx-next { right: 2vw; } .gx-lb-close { top: 2vh; right: 2vw; }
  .gx-caption { position: absolute; bottom: 2.5vh; left: 0; right: 0; text-align: center; color: #ddd; font-size: 13px; }
  `;

  let ui = null;
  const state = { place: null, data: null, tab: 'photos', lbIndex: -1, seq: 0, photos: [], photoSet: new Set(), rv: null, renderedTab: null };

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function buildUi() {
    const host = document.createElement('div');
    host.id = 'gx-host';
    const root = host.attachShadow({ mode: 'open' });
    const style = el('style');
    style.textContent = CSS;
    const modal = el('div', 'gx-modal');
    modal.hidden = true;
    const dialog = el('div', 'gx-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const head = el('div', 'gx-head');
    const headText = el('div', 'gx-head-text');
    const title = el('div', 'gx-title');
    const sub = el('div', 'gx-sub');
    headText.append(title, sub);
    const link = el('a', 'gx-link', 'Open in Google Maps ↗');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const close = el('button', 'gx-close', '×');
    close.title = 'Close (Esc)';
    head.append(headText, link, close);

    const bar = el('div', 'gx-bar');
    const tabs = el('div', 'gx-tabs');
    tabs.setAttribute('role', 'tablist');
    const tabPhotos = el('button', null, 'Photos');
    tabPhotos.dataset.tab = 'photos';
    const tabReviews = el('button', null, 'Reviews');
    tabReviews.dataset.tab = 'reviews';
    tabs.append(tabPhotos, tabReviews);
    const form = el('form', 'gx-search');
    const input = el('input');
    input.placeholder = 'Wrong place? Search Google Maps…';
    form.append(input, el('button', null, 'Search'));
    bar.append(tabs, form);

    const body = el('div', 'gx-body');
    dialog.append(head, bar, body);

    const lightbox = el('div', 'gx-lightbox');
    lightbox.hidden = true;
    const lbImg = el('img');
    lbImg.alt = '';
    const prev = el('button', 'gx-prev', '‹');
    const next = el('button', 'gx-next', '›');
    const lbClose = el('button', 'gx-lb-close', '×');
    const caption = el('div', 'gx-caption');
    lightbox.append(lbImg, prev, next, lbClose, caption);

    modal.append(dialog, lightbox);
    root.append(style, modal);
    document.body.append(host);

    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    close.addEventListener('click', closeModal);
    [tabPhotos, tabReviews].forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (q) load(q === state.place.name ? null : q, { fresh: true });
    });
    lightbox.addEventListener('click', (e) => { if (e.target === lightbox) closeLightbox(); });
    prev.addEventListener('click', () => stepLightbox(-1));
    next.addEventListener('click', () => stepLightbox(1));
    lbClose.addEventListener('click', closeLightbox);
    // Keep mapy.com from seeing keys/wheel while the modal is open.
    ['keydown', 'keyup', 'keypress', 'wheel'].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));

    return { host, modal, title, sub, link, tabPhotos, tabReviews, input, body, lightbox, lbImg, caption };
  }

  function onKey(e) {
    if (!ui || ui.modal.hidden) return;
    if (e.key === 'Escape') {
      if (!ui.lightbox.hidden) closeLightbox(); else closeModal();
    } else if (!ui.lightbox.hidden && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      stepLightbox(e.key === 'ArrowLeft' ? -1 : 1);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  document.addEventListener('keydown', onKey, true);

  function openModal(tab) {
    const place = currentPlace();
    if (!place) return;
    if (!ui) ui = buildUi();
    state.tab = tab;
    ui.modal.hidden = false;
    ui.input.value = place.name;
    const samePlace = state.place && state.place.name === place.name && state.place.lat === place.lat;
    if (!samePlace || !state.data || state.data.ok === false) {
      state.place = place;
      load(null);
    } else {
      if (state.rv.error) resetReviews(state.rv.sort); // a failed review load is retried on reopen
      showTab(tab);
    }
  }

  function closeModal() {
    if (!ui) return;
    closeLightbox();
    ui.modal.hidden = true;
  }

  function showTab(tab) {
    state.tab = tab;
    render();
    if (tab === 'reviews' && state.data && state.data.ok && !state.rv.started) loadReviews();
  }

  async function load(query, { fresh = false } = {}) {
    const seq = ++state.seq;
    state.data = { loading: true };
    resetReviews();
    render();
    let res;
    try {
      res = await browser.runtime.sendMessage(lookupMessage(state.place, query, fresh));
    } catch (e) {
      res = { ok: false, error: 'network', detail: String(e.message || e) };
    }
    if (seq !== state.seq) return;
    // 'stale': another tab moved on while we shared its in-flight lookup — just ask again.
    if (res && res.error === 'stale') { load(query, { fresh }); return; }
    state.data = res;
    state.photos = res && res.ok ? res.place.photos.slice() : [];
    state.photoSet = new Set(state.photos.map((p) => p.url));
    showTab(state.tab);
  }

  // ---------- paginated reviews ----------

  function resetReviews(sort = 'relevant') {
    state.rv = { sort, list: [], ids: new Set(), token: null, started: false, done: false, loading: false, error: null, gen: (state.rv ? state.rv.gen : 0) + 1 };
  }

  /**
   * Fetch the next page of reviews (first page if none yet). Their photos join the gallery.
   * minNewPhotos: keep paging (max 3 pages) until that many photos were added.
   */
  async function loadReviews({ minNewPhotos = 0 } = {}) {
    const rv = state.rv;
    if (rv.loading || rv.done || !state.data || !state.data.ok) return;
    const { seq } = state;
    const fid = state.data.place.fid;
    let added = 0;
    rv.loading = true;
    rv.started = true;
    rv.error = null;
    render();
    for (let page = 0; page < 3; page++) {
      let res;
      try {
        res = await browser.runtime.sendMessage({ type: 'gx-reviews', fid, sort: G.REVIEW_SORT[rv.sort], token: rv.token, lang, req: `${seq}:${rv.gen}` });
      } catch (e) {
        res = { ok: false, error: 'network', detail: String(e.message || e) };
      }
      if (seq !== state.seq || rv !== state.rv) return; // place or sort changed meanwhile
      if (!res || !res.ok) { rv.error = res || { error: 'network' }; break; }
      for (const r of res.reviews) {
        if (rv.ids.has(r.id)) continue;
        rv.ids.add(r.id);
        rv.list.push(r);
        for (const url of r.photos) {
          if (state.photoSet.has(url)) continue;
          state.photoSet.add(url);
          state.photos.push({ url, source: 'review' });
          added++;
        }
      }
      rv.token = res.nextToken;
      rv.done = !res.nextToken;
      if (rv.done || added >= minNewPhotos) break;
    }
    rv.loading = false;
    render();
  }

  const ERRORS = {
    consent: 'Google wants you to answer its cookie consent first. Open Google Maps, accept or reject cookies there, then click Search again.',
    captcha: 'Google thinks the traffic is automated and asks for a check. Open Google Maps, complete the check, then try again in a while.',
    not_found: 'Google Maps did not find this place. Try a different name in the search box.',
    no_match: 'Google Maps has nothing matching this place at this spot, so nothing is shown rather than a different place. If you know its name on Google Maps, try it in the search box.',
    parse: 'Google Maps answered, but its data could not be read (Google may have changed its format).',
    network: 'Could not reach Google Maps.',
  };

  function stars(n) {
    const full = Math.round(n || 0);
    return '★'.repeat(full) + '☆'.repeat(Math.max(0, 5 - full));
  }

  function render() {
    const { data } = state;
    const body = ui.body;
    const keepScroll = state.renderedTab === state.tab ? body.scrollTop : 0;
    state.renderedTab = state.tab;
    body.replaceChildren();
    ui.tabPhotos.setAttribute('aria-selected', String(state.tab === 'photos'));
    ui.tabReviews.setAttribute('aria-selected', String(state.tab === 'reviews'));
    ui.link.href = (data && data.ok && data.place.mapsUrl) || (data && data.openUrl) || mapsSearchUrl(state.place);

    if (!data || data.loading) {
      ui.title.textContent = state.place.name;
      ui.sub.textContent = 'Google Maps';
      ui.tabPhotos.textContent = 'Photos';
      ui.tabReviews.textContent = 'Reviews';
      body.append(el('div', 'gx-loading', 'Looking the place up on Google Maps…'));
      return;
    }
    if (!data.ok) {
      ui.title.textContent = state.place.name;
      ui.sub.textContent = 'Google Maps';
      body.append(errorBox(data, 'Open Google Maps ↗', data.openUrl || mapsSearchUrl(state.place)));
      return;
    }

    const p = data.place;
    ui.title.textContent = p.name;
    ui.sub.replaceChildren();
    if (p.rating != null) {
      ui.sub.append(el('span', 'gx-stars', stars(p.rating)), ` ${p.rating.toFixed(1)}`);
      if (p.ratingCount != null) ui.sub.append(` (${p.ratingCount.toLocaleString()})`);
      ui.sub.append(' · ');
    }
    ui.sub.append([p.category, p.address].filter(Boolean).join(' · '));
    ui.tabPhotos.textContent = `Photos (${state.photos.length}${state.rv.done ? '' : '+'})`;
    ui.tabReviews.textContent = `Reviews (${(p.ratingCount != null ? p.ratingCount : p.reviews.length).toLocaleString()})`;

    if (state.tab === 'photos') renderPhotos(p, body); else renderReviews(p, body);
    body.scrollTop = keepScroll;
  }

  function errorBox(err, linkText, href) {
    const box = el('div', 'gx-error', ERRORS[err.error] || ERRORS.network);
    if (err.detail && ['network', 'parse', 'no_match'].includes(err.error)) box.append(el('div', 'gx-detail', err.detail));
    const a = el('a', null, linkText);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    box.append(el('br'), a);
    return box;
  }

  /**
   * mapy.com is cross-origin isolated (COEP: require-corp), so Google images must load in CORS
   * mode. Firefox can't attach an Origin header to loads started by a content script, so the src
   * is set through the page's own view of the element (wrappedJSObject): the page starts the load.
   */
  function setGoogleSrc(img, url) {
    img.referrerPolicy = 'no-referrer';
    img.crossOrigin = 'anonymous';
    if (img.wrappedJSObject) img.wrappedJSObject.src = url; else img.src = url;
  }

  function thumb(url, index) {
    const img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    setGoogleSrc(img, G.photoUrl(url, THUMB[0], THUMB[1]));
    img.addEventListener('click', () => openLightbox(index));
    return img;
  }

  function moreButton(cls, label) {
    const rv = state.rv;
    const btn = el('button', `gx-more ${cls}`, rv.loading ? 'Loading…' : label);
    btn.disabled = rv.loading;
    return btn;
  }

  function renderPhotos(p, body) {
    if (!state.photos.length && state.rv.done) {
      body.append(el('div', 'gx-empty', 'Google Maps has no photos for this place here.'));
    }
    const groups = [['place', 'Photos of the place'], ['review', 'From reviews']];
    for (const [source, label] of groups) {
      const items = state.photos.map((ph, i) => [ph, i]).filter(([ph]) => ph.source === source);
      if (!items.length) continue;
      body.append(el('div', 'gx-section', `${label} · ${items.length}`));
      const grid = el('div', 'gx-grid');
      items.forEach(([ph, i]) => grid.append(thumb(ph.url, i)));
      body.append(grid);
    }
    if (!state.rv.done) {
      const btn = moreButton('gx-more-photos', 'Load more photos from reviews');
      btn.addEventListener('click', () => loadReviews({ minNewPhotos: 1 }));
      body.append(btn);
    }
    if (state.rv.error) body.append(retryNote(`Couldn't load more: ${ERRORS[state.rv.error.error] || ERRORS.network}`));
    addMoreNote(body, p, 'See all photos on Google Maps ↗');
  }

  function retryNote(text) {
    const note = el('div', 'gx-note', text + ' ');
    const btn = el('button', 'gx-more gx-retry', 'Try again');
    btn.addEventListener('click', () => loadReviews());
    note.append(btn);
    return note;
  }

  function renderReviews(p, body) {
    const rv = state.rv;
    const bar = el('div', 'gx-rbar');
    const sel = el('select', 'gx-sort');
    sel.title = 'Sort reviews';
    for (const [value, label] of [['relevant', 'Most relevant'], ['newest', 'Newest'], ['highest', 'Highest rating'], ['lowest', 'Lowest rating']]) {
      const o = el('option', null, label);
      o.value = value;
      sel.append(o);
    }
    sel.value = rv.sort;
    sel.addEventListener('change', () => { resetReviews(sel.value); loadReviews(); });
    bar.append(sel);
    body.append(bar);

    // Until Google's review pages arrive (or if they fail), show the reviews embedded in the place data.
    const list = rv.list.length ? rv.list : (rv.loading ? [] : p.reviews);
    if (!list.length) body.append(el('div', rv.loading ? 'gx-loading' : 'gx-empty', rv.loading ? 'Loading reviews…' : 'No reviews on Google Maps for this place.'));
    const indexOf = new Map(state.photos.map((ph, i) => [ph.url, i]));
    for (const r of list) body.append(reviewCard(r, indexOf));

    if (rv.error) body.append(retryNote(`Couldn't load reviews from Google: ${ERRORS[rv.error.error] || ERRORS.network}`));
    if (rv.started && !rv.done && !rv.error && rv.list.length) {
      const btn = moreButton('gx-more-reviews', 'Load more reviews');
      btn.addEventListener('click', () => loadReviews());
      body.append(btn);
    }
    const total = p.ratingCount ? ` all ${p.ratingCount.toLocaleString()}` : '';
    addMoreNote(body, p, `Read${total} reviews on Google Maps ↗`);
  }

  function reviewCard(r, indexOf) {
    const card = el('div', 'gx-review');
    if (r.id) card.dataset.id = r.id;
    const head = el('div', 'gx-review-head');
    if (r.avatar) {
      const av = el('img');
      av.alt = '';
      setGoogleSrc(av, r.avatar);
      head.append(av);
    }
    const who = el('div');
    who.append(el('div', 'gx-author', r.author || 'Google user'));
    const meta = el('div', 'gx-when');
    if (r.rating) meta.append(el('span', 'gx-stars', stars(r.rating)), ' ');
    meta.append(r.when || '');
    who.append(meta);
    head.append(who);
    card.append(head);
    if (r.text) card.append(el('p', 'gx-text', r.text));
    const photos = r.photos.filter((u) => indexOf.has(u));
    if (photos.length) {
      const strip = el('div', 'gx-rphotos');
      photos.forEach((u) => strip.append(thumb(u, indexOf.get(u))));
      card.append(strip);
    }
    return card;
  }

  function addMoreNote(body, p, text) {
    const note = el('div', 'gx-note');
    const a = el('a', null, text);
    a.href = p.mapsUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    note.append(a);
    body.append(note);
  }

  function openLightbox(i) {
    state.lbIndex = i;
    ui.lightbox.hidden = false;
    showLightbox();
  }

  function showLightbox() {
    const ph = state.photos[state.lbIndex];
    setGoogleSrc(ui.lbImg, G.photoUrl(ph.url, FULL[0], FULL[1]));
    ui.caption.textContent = `${state.lbIndex + 1} / ${state.photos.length} · ${ph.source === 'review' ? 'From a review' : 'Place photo'} · Google Maps`;
  }

  function stepLightbox(d) {
    const n = state.photos.length;
    state.lbIndex = (state.lbIndex + d + n) % n;
    showLightbox();
  }

  function closeLightbox() {
    if (!ui) return;
    ui.lightbox.hidden = true;
    ui.lbImg.removeAttribute('src');
  }
})();
