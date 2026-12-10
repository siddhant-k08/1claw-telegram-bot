import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/ratelimit.mjs';

test('allows up to limit per window, then reports wait seconds', () => {
  const clock = { t: 0 };
  const rl = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => clock.t });
  assert.equal(rl.check('u'), 0);
  assert.equal(rl.check('u'), 0);
  clock.t = 30_000;
  assert.equal(rl.check('u'), 30);
  clock.t = 60_001;
  assert.equal(rl.check('u'), 0);
});
