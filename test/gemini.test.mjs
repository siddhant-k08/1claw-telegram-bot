import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askGemini, GeminiError } from '../src/gemini.mjs';
import { jsonResponse, mockFetch } from './helpers.mjs';

const ok = jsonResponse(200, {
  candidates: [{ content: { parts: [{ text: '{"answer":"Paris"}' }] } }],
});
const noSleep = async () => {};

function sequence(...responses) {
  let i = 0;
  return mockFetch([[() => true, () => responses[Math.min(i++, responses.length - 1)]]]);
}

test('sends JSON mode request with the key in a header, not the URL', async () => {
  const f = sequence(ok);
  const answer = await askGemini({ apiKey: 'AIza-k', question: 'Capital of France?', fetchImpl: f, sleep: noSleep });
  assert.equal(answer, 'Paris');
  const { url, init } = f.calls[0];
  assert.match(url, /models\/gemini-3\.1-flash-lite:generateContent$/);
  assert.ok(!url.includes('AIza-k'));
  assert.equal(init.headers['x-goog-api-key'], 'AIza-k');
  const body = JSON.parse(init.body);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.contents[0].parts[0].text, 'Capital of France?');
});

test('retries on 503 and 500 then succeeds', async () => {
  const f = sequence(jsonResponse(503, {}), jsonResponse(500, {}), ok);
  assert.equal(await askGemini({ apiKey: 'k', question: 'q', fetchImpl: f, sleep: noSleep }), 'Paris');
  assert.equal(f.calls.length, 3);
});

test('gives up after max retries on 503', async () => {
  const f = sequence(jsonResponse(503, {}));
  await assert.rejects(askGemini({ apiKey: 'k', question: 'q', fetchImpl: f, sleep: noSleep }), (e) => e.kind === 'server');
  assert.equal(f.calls.length, 3);
});

test('never retries on 429', async () => {
  const f = sequence(jsonResponse(429, {}), ok);
  await assert.rejects(
    askGemini({ apiKey: 'k', question: 'q', fetchImpl: f, sleep: noSleep }),
    (e) => e instanceof GeminiError && e.kind === 'quota',
  );
  assert.equal(f.calls.length, 1);
});

test('400 API_KEY_INVALID is reported as auth error', async () => {
  const f = sequence(jsonResponse(400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }));
  await assert.rejects(askGemini({ apiKey: 'k', question: 'q', fetchImpl: f, sleep: noSleep }), (e) => e.kind === 'auth');
  assert.equal(f.calls.length, 1);
});

test('non-JSON model output is a parse error', async () => {
  const f = sequence(jsonResponse(200, { candidates: [{ content: { parts: [{ text: 'not json' }] } }] }));
  await assert.rejects(askGemini({ apiKey: 'k', question: 'q', fetchImpl: f, sleep: noSleep }), (e) => e.kind === 'parse');
});
