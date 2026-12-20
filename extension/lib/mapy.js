/*
 * The mapy.com place a user opened, as mapy.com itself describes it, in English: the same "detail"
 * call mapy.com's page makes (mapy.com/en shows the result). Needs FRPC (lib/frpc.js).
 */
(function (root) {
  'use strict';

  const ENDPOINT = 'https://mapy.com/api/poiagg';

  /** { source, id } of the place open in a mapy.com URL, or null when none is open. */
  function placeRef(href) {
    let u;
    try { u = new URL(href); } catch (e) { return null; }
    const source = u.searchParams.get('source');
    const id = u.searchParams.get('id');
    if (!source || !/^[a-z]+$/i.test(source) || !/^\d+$/.test(id || '')) return null;
    return { source, id: Number(id) };
  }

  function detailRequest(source, id, lang) {
    return {
      url: ENDPOINT,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-frpc', Accept: 'application/x-frpc' },
        body: root.FRPC.encodeCall('detail', [source, id, { lang: [lang], version: 2 }]),
      },
    };
  }

  function distanceKm(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
      + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }

  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

  /**
   * The answer of the detail call → { title, local, type, lat, lng, sizeKm, street, houseNumber, city, unnamed }.
   * sizeKm: diagonal of the place's outline (0 for a point); unnamed: the title is only the kind of place.
   */
  function parseDetail(answer) {
    const poi = (answer && answer.poi) || {};
    const vars = poi.titleVars || {};
    const ext = poi.extend || {};
    const address = ext.address || {};
    const mark = poi.mark || {};
    const box = ext.bbox;
    const title = String(poi.title || vars.titleMain || '').trim();
    const type = String(poi.typeName || vars.specification || '').trim();
    const sizeKm = box && Number.isFinite(box.leftBottomLatitude)
      ? distanceKm(box.leftBottomLatitude, box.leftBottomLongitude, box.rightTopLatitude, box.rightTopLongitude) : 0;
    return {
      title,
      local: String(vars.titleSub || address.poi_native || '').trim(),
      type,
      lat: typeof mark.lat === 'number' ? mark.lat : NaN,
      lng: typeof mark.lon === 'number' ? mark.lon : NaN,
      sizeKm,
      street: String(address.street || '').trim(),
      houseNumber: String(address.street_num || poi.houseNumber || '').trim(),
      city: String(address.city || '').trim(),
      unnamed: !title || norm(title) === norm(type),
    };
  }

  root.Mapy = { placeRef, detailRequest, parseDetail };
})(typeof globalThis !== 'undefined' ? globalThis : this);
