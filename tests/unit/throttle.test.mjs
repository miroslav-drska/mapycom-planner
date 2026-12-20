import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

await import(new URL('../../extension/lib/throttle.js', import.meta.url));
const { createThrottle } = globalThis.GThrottle;

const GAP = 120;

test('separate actions start at least gapMs apart', async () => {
  const action = createThrottle(GAP);
  const starts = [];
  await Promise.all([1, 2, 3].map(() => action(async () => { starts.push(performance.now()); })));
  assert.equal(starts.length, 3);
  assert.ok(starts[1] - starts[0] >= GAP - 5, `${starts[1] - starts[0]}`);
  assert.ok(starts[2] - starts[1] >= GAP - 5, `${starts[2] - starts[1]}`);
});

test('the first action starts immediately', async () => {
  const action = createThrottle(GAP);
  const t0 = performance.now();
  await action(async () => {});
  assert.ok(performance.now() - t0 < 30);
});

test('a slow action does not hold up the next one beyond the gap', async () => {
  const action = createThrottle(GAP);
  const t0 = performance.now();
  const slow = action(() => sleep(GAP * 4));
  let secondStart;
  await action(async () => { secondStart = performance.now() - t0; });
  assert.ok(secondStart < GAP * 2, `second started after ${secondStart} ms`);
  await slow;
});

test('a stale action is skipped before it starts', async () => {
  const action = createThrottle(GAP);
  await action(async () => {});
  let ran = false;
  await assert.rejects(action(async () => { ran = true; }, () => true), (e) => e.code === 'stale');
  assert.equal(ran, false);
});

test('an action that throws does not break the queue', async () => {
  const action = createThrottle(GAP);
  await assert.rejects(action(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await action(async () => 42), 42);
});
