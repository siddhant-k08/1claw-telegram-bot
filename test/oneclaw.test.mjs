import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOneClaw, encodePath } from '../src/oneclaw.mjs';
import { jsonResponse, mockFetch } from './helpers.mjs';

const VAULT = 'v-1';
const isAuth = (u) => u.endsWith('/v1/auth/agent-token');
const tokenOk = jsonResponse(200, { access_token: 'jwt-1', token_type: 'Bearer', expires_in: 900 });

function make(routes, clock = { t: 0 }) {
  const fetchImpl = mockFetch(routes);
  const client = createOneClaw({ apiKey: 'ocv_x', agentId: 'a-1', vaultId: VAULT, fetchImpl, now: () => clock.t });
  return { client, fetchImpl, clock };
}

test('exchanges the agent key once and reuses the JWT', async () => {
  const { client, fetchImpl } = make([
    [isAuth, tokenOk],
    [(u) => u.includes('/secrets/users/1/gemini'), jsonResponse(200, { value: 'AIza-secret' })],
  ]);
  assert.equal(await client.getSecret('users/1/gemini'), 'AIza-secret');
  assert.equal(await client.getSecret('users/1/gemini'), 'AIza-secret');
  assert.equal(fetchImpl.calls.filter((c) => isAuth(c.url)).length, 1);
  assert.equal(client.stats.total, 3);
  assert.deepEqual(client.stats.byOp, { auth: 1, get: 2 });
  const auth = JSON.parse(fetchImpl.calls[0].init.body);
  assert.deepEqual(auth, { agent_id: 'a-1', api_key: 'ocv_x' });
  assert.equal(fetchImpl.calls[1].init.headers.Authorization, 'Bearer jwt-1');
});

test('refreshes the JWT only when near expiry', async () => {
  const { client, fetchImpl, clock } = make([
    [isAuth, tokenOk],
    [() => true, jsonResponse(200, { value: 'v' })],
  ]);
  await client.getSecret('p');
  clock.t = 850_000; // within 60s of 900s expiry
  await client.getSecret('p');
  assert.equal(fetchImpl.calls.filter((c) => isAuth(c.url)).length, 2);
});

test('404 and 410 mean no secret', async () => {
  const { client } = make([
    [isAuth, tokenOk],
    [(u) => u.endsWith('/missing'), jsonResponse(404, { title: 'Not Found' })],
    [(u) => u.endsWith('/gone'), jsonResponse(410, { title: 'Gone' })],
  ]);
  assert.equal(await client.getSecret('missing'), null);
  assert.equal(await client.getSecret('gone'), null);
});

test('PUT sends type api_key and DELETE reports existence', async () => {
  const { client, fetchImpl } = make([
    [isAuth, tokenOk],
    [(u, i) => i.method === 'PUT', jsonResponse(201, { path: 'users/1/gemini', version: 1 })],
    [(u, i) => i.method === 'DELETE' && u.endsWith('/1/gemini'), jsonResponse(204)],
    [(u, i) => i.method === 'DELETE', jsonResponse(404, {})],
  ]);
  await client.putSecret('users/1/gemini', 'AIza-k');
  const put = fetchImpl.calls.find((c) => c.init.method === 'PUT');
  assert.equal(put.url, `https://api.1claw.co/v1/vaults/${VAULT}/secrets/users/1/gemini`);
  assert.equal(JSON.parse(put.init.body).type, 'api_key');
  assert.equal(await client.deleteSecret('users/1/gemini'), true);
  assert.equal(await client.deleteSecret('users/2/gemini'), false);
});

test('hasSecret uses list metadata and matches the exact path', async () => {
  const { client, fetchImpl } = make([
    [isAuth, tokenOk],
    [(u) => u.includes('?prefix='), jsonResponse(200, { secrets: [{ path: 'users/1/gemini' }] })],
  ]);
  assert.equal(await client.hasSecret('users/1/gemini'), true);
  assert.equal(await client.hasSecret('users/1/gem'), false);
  assert.match(fetchImpl.calls[1].url, /secrets\?prefix=users%2F1%2Fgemini$/);
});

test('retries once on 401 but token exchange is throttled to once per 60s', async () => {
  const { client } = make([
    [isAuth, tokenOk],
    [() => true, jsonResponse(401, { title: 'Unauthorized' })],
  ]);
  await assert.rejects(client.getSecret('p'), /throttled/);
  assert.equal(client.stats.byOp.auth, 1);
});

test('errors carry status and type but never the API key', async () => {
  const { client } = make([
    [isAuth, tokenOk],
    [() => true, jsonResponse(403, { type: 'resource_limit_exceeded', detail: 'limit' })],
  ]);
  await assert.rejects(client.putSecret('p', 'AIza-very-secret'), (err) => {
    assert.equal(err.status, 403);
    assert.equal(err.type, 'resource_limit_exceeded');
    assert.ok(!err.message.includes('AIza-very-secret'));
    assert.ok(!err.message.includes('ocv_x'));
    return true;
  });
});

test('records month-to-date usage header', async () => {
  const { client } = make([
    [isAuth, tokenOk],
    [() => true, jsonResponse(200, { value: 'v' }, { 'X-RateLimit-Requests-Used': '17' })],
  ]);
  await client.getSecret('p');
  assert.equal(client.stats.quotaUsed, '17');
});

test('encodePath keeps slashes and escapes segments', () => {
  assert.equal(encodePath('users/12/gemini'), 'users/12/gemini');
  assert.equal(encodePath('a b/c?d'), 'a%20b/c%3Fd');
});
