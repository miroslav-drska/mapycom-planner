import { test } from 'node:test';
import assert from 'node:assert/strict';
import { G, fixture } from './helpers.mjs';

const FID = '0x470b951e6c24b7c3:0x2acf3c88af12259f'; // Pražský hrad
const ENDPOINT = 'https://www.google.com/httpservice/web/PrivateLocalSearchUiDataService/GetLocalBoqProxy?msc=gwsrpc&reqpld=';
const nulls = (n) => Array(n).fill(null);

test('reviewsUrl: first page payload = [null,[null×9,[null,sort,null×7,10,null,[fid]]]]', () => {
  const payload = [null, [...nulls(9), [null, 2, ...nulls(7), 10, null, [FID]]]];
  assert.equal(G.reviewsUrl(FID, 2, null, 'cs'), `${ENDPOINT}${encodeURIComponent(JSON.stringify(payload))}&hl=cs`);
});

test('reviewsUrl: next page payload = [null,[null×9,[null,sort,null×9,[fid],null×7,token]]]', () => {
  const payload = [null, [...nulls(9), [null, 1, ...nulls(9), [FID], ...nulls(7), 'TOKEN']]];
  assert.equal(G.reviewsUrl(FID, 1, 'TOKEN', 'en'), `${ENDPOINT}${encodeURIComponent(JSON.stringify(payload))}&hl=en`);
});

test('parseReviewsPage: page 1 → 10 reviews with id/author/rating/when, text, photos and a next token', () => {
  const { reviews, nextToken } = G.parseReviewsPage(fixture('reviews-p1.json.txt'));
  assert.equal(reviews.length, 10);
  assert.equal(typeof nextToken, 'string');
  assert.ok(nextToken.length > 10);
  const first = reviews[0];
  assert.equal(first.author, 'David Solver');
  assert.equal(first.rating, 5);
  assert.equal(first.when, 'před 2 týdny');
  assert.match(first.avatar, /^https:\/\/lh3\.googleusercontent\.com\/a-\//);
  assert.match(first.text, /^Krásná a majestátní historická památka/);
  for (const r of reviews) {
    assert.ok(r.id && r.author && r.when, JSON.stringify(r).slice(0, 120));
    assert.ok(r.rating >= 1 && r.rating <= 5);
    assert.ok(r.photos.length > 0, 'every page-1 review has photos in this fixture');
    assert.ok(r.photos.every((u) => /^https:\/\/lh\d\.googleusercontent\.com\/[\w-]+\/[\w-]+$/.test(u)), r.photos[0]);
  }
});

test('parseReviewsPage: page 2 → 20 new reviews (ids disjoint from page 1), next token', () => {
  const p1 = G.parseReviewsPage(fixture('reviews-p1.json.txt'));
  const p2 = G.parseReviewsPage(fixture('reviews-p2.json.txt'));
  assert.equal(p2.reviews.length, 20);
  const ids1 = new Set(p1.reviews.map((r) => r.id));
  assert.equal(p2.reviews.filter((r) => ids1.has(r.id)).length, 0);
  assert.equal(typeof p2.nextToken, 'string');
});

test('parseReviewsPage: empty / unexpected response → no reviews, no token, no throw', () => {
  assert.deepEqual(G.parseReviewsPage(")]}'\n[null,null]"), { reviews: [], nextToken: null });
});

test('parseReviewsPage: reviews whose id is missing still get distinct ids (so dedup keeps them)', () => {
  const page = JSON.parse(fixture('reviews-p1.json.txt').split(")]}'")[1]);
  for (const r of page[1][10][2]) r[5] = null; // as if Google moved the id
  const { reviews } = G.parseReviewsPage(")]}'\n" + JSON.stringify(page));
  assert.equal(reviews.length, 10);
  assert.ok(reviews.every((r) => r.id), 'every review needs an id');
  assert.equal(new Set(reviews.map((r) => r.id)).size, 10);
});
