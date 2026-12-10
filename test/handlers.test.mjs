import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlers, createKeyStore, userKeyPath } from '../src/handlers.mjs';
import { createRateLimiter } from '../src/ratelimit.mjs';
import { GeminiError } from '../src/gemini.mjs';
import { validateGeminiKey, validateQuestion } from '../src/validate.mjs';
import { fakeCtx, silentLog } from './helpers.mjs';

const KEY = 'AIza' + 'B'.repeat(35);

function fakeVault(initial = {}) {
  const store = new Map(Object.entries(initial));
  const calls = { get: 0, put: 0, del: 0, list: 0 };
  return {
    calls,
    store,
    async getSecret(p) {
      calls.get++;
      return store.get(p) ?? null;
    },
    async putSecret(p, v) {
      calls.put++;
      store.set(p, v);
    },
    async deleteSecret(p) {
      calls.del++;
      return store.delete(p);
    },
    async hasSecret(p) {
      calls.list++;
      return store.has(p);
    },
  };
}

function setup({ vault = fakeVault(), ask = async () => 'answer', limit = 100, clock = { t: 0 } } = {}) {
  const now = () => clock.t;
  const keys = createKeyStore({ vault, now });
  const lim = () => createRateLimiter({ limit, windowMs: 60_000, now });
  const h = createHandlers({ keys, ask, log: silentLog, limits: { ask: lim(), setkey: lim(), manage: lim() } });
  return { h, vault, clock };
}

test('userKeyPath follows users/<telegram_id>/gemini', () => {
  assert.equal(userKeyPath(123), 'users/123/gemini');
});

test('validation', () => {
  assert.equal(validateGeminiKey(` ${KEY} `).value, KEY);
  assert.equal(validateGeminiKey('sk-123').ok, false);
  assert.equal(validateGeminiKey('').ok, false);
  assert.equal(validateQuestion('').ok, false);
  assert.equal(validateQuestion('x'.repeat(2001)).ok, false);
  assert.equal(validateQuestion(' hi ').value, 'hi');
});

test('/setkey deletes the message first, then stores in the vault', async () => {
  const { h, vault } = setup();
  const ctx = fakeCtx({ id: 7, match: KEY });
  await h.setkey(ctx);
  assert.equal(ctx.events[0], 'delete');
  assert.equal(vault.store.get('users/7/gemini'), KEY);
  assert.ok(ctx.events.every((e) => !e.includes(KEY)), 'key never echoed back');
});

test('/setkey deletes even when the key is invalid, and stores nothing', async () => {
  const { h, vault } = setup();
  const ctx = fakeCtx({ match: 'not-a-key' });
  await h.setkey(ctx);
  assert.equal(ctx.events[0], 'delete');
  assert.equal(vault.calls.put, 0);
});

test('/setkey in a group deletes and refuses to store', async () => {
  const { h, vault } = setup();
  const ctx = fakeCtx({ chatType: 'group', match: KEY });
  await h.setkey(ctx);
  assert.equal(ctx.events[0], 'delete');
  assert.equal(vault.calls.put, 0);
  assert.match(ctx.events[1], /revoke it/);
});

test('/ask uses the vault once, then the 5 minute cache', async () => {
  const vault = fakeVault({ 'users/42/gemini': KEY });
  const seen = [];
  const { h, clock } = setup({ vault, ask: async ({ apiKey, question }) => (seen.push(apiKey), `A:${question}`) });
  await h.ask(fakeCtx({ match: 'one' }));
  await h.ask(fakeCtx({ match: 'two' }));
  assert.equal(vault.calls.get, 1);
  clock.t = 5 * 60_000 + 1;
  await h.ask(fakeCtx({ match: 'three' }));
  assert.equal(vault.calls.get, 2);
  assert.deepEqual(seen, [KEY, KEY, KEY]);
});

test('concurrent /ask calls share one vault fetch', async () => {
  const vault = fakeVault({ 'users/42/gemini': KEY });
  const { h } = setup({ vault });
  await Promise.all([h.ask(fakeCtx({ match: 'a' })), h.ask(fakeCtx({ match: 'b' }))]);
  assert.equal(vault.calls.get, 1);
});

test('/ask without a key tells the user to /setkey', async () => {
  const { h } = setup();
  const ctx = fakeCtx({ match: 'hi' });
  await h.ask(ctx);
  assert.match(ctx.events.at(-1), /\/setkey/);
});

test('/ask with a rejected Gemini key drops the cache', async () => {
  const vault = fakeVault({ 'users/42/gemini': KEY });
  const { h } = setup({
    vault,
    ask: async () => {
      throw new GeminiError('bad', { kind: 'auth' });
    },
  });
  await h.ask(fakeCtx({ match: 'a' }));
  await h.ask(fakeCtx({ match: 'b' }));
  assert.equal(vault.calls.get, 2);
});

test('/status never reveals the key and uses list, not get', async () => {
  const vault = fakeVault({ 'users/42/gemini': KEY });
  const { h } = setup({ vault });
  const ctx = fakeCtx();
  await h.status(ctx);
  await h.status(ctx);
  assert.match(ctx.events[0], /is stored/);
  assert.ok(ctx.events.every((e) => !e.includes(KEY) && !e.includes('AIza')));
  assert.equal(vault.calls.get, 0);
  assert.equal(vault.calls.list, 1, 'second /status served from cache');
});

test('/status after /setkey needs no vault call', async () => {
  const { h, vault } = setup();
  await h.setkey(fakeCtx({ match: KEY }));
  const ctx = fakeCtx();
  await h.status(ctx);
  assert.equal(vault.calls.list, 0);
  assert.match(ctx.events[0], /is stored/);
});

test('/removekey deletes the secret and clears the cache', async () => {
  const vault = fakeVault({ 'users/42/gemini': KEY });
  const { h } = setup({ vault });
  await h.ask(fakeCtx({ match: 'warm cache' }));
  const ctx = fakeCtx();
  await h.removekey(ctx);
  assert.match(ctx.events[0], /deleted/);
  assert.equal(vault.store.has('users/42/gemini'), false);
  const after = fakeCtx({ match: 'q' });
  await h.ask(after);
  assert.match(after.events.at(-1), /No key stored/);
});

test('rate limiting blocks per user, not globally', async () => {
  const vault = fakeVault({ 'users/1/gemini': KEY, 'users/2/gemini': KEY });
  const { h } = setup({ vault, limit: 1 });
  await h.ask(fakeCtx({ id: 1, match: 'a' }));
  const blocked = fakeCtx({ id: 1, match: 'b' });
  await h.ask(blocked);
  assert.match(blocked.events[0], /Slow down/);
  const other = fakeCtx({ id: 2, match: 'c' });
  await h.ask(other);
  assert.equal(other.events[0], 'reply:answer');
});

test('vault quota errors produce a friendly message', async () => {
  const vault = fakeVault();
  vault.putSecret = async () => {
    const { OneClawError } = await import('../src/oneclaw.mjs');
    throw new OneClawError('x', { status: 402 });
  };
  const { h } = setup({ vault });
  const ctx = fakeCtx({ match: KEY });
  await h.setkey(ctx);
  assert.match(ctx.events.at(-1), /quota/);
});
