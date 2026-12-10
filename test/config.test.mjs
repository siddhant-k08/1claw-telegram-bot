import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError } from '../src/config.mjs';
import { mask } from '../src/log.mjs';

const UUID = '00000000-0000-4000-8000-000000000000';

test('fails fast listing every missing variable', () => {
  assert.throws(
    () => loadConfig({}),
    (err) =>
      err instanceof ConfigError &&
      /ONECLAW_API_KEY is missing/.test(err.message) &&
      /ONECLAW_AGENT_ID is missing/.test(err.message) &&
      /VAULT_ID is missing/.test(err.message),
  );
});

test('rejects malformed values without echoing the key', () => {
  assert.throws(
    () => loadConfig({ ONECLAW_API_KEY: 'sk-secretvalue', ONECLAW_AGENT_ID: 'x', VAULT_ID: UUID }),
    (err) => !err.message.includes('sk-secretvalue') && /not a valid UUID/.test(err.message),
  );
});

test('accepts valid config', () => {
  const cfg = loadConfig({ ONECLAW_API_KEY: 'ocv_abc', ONECLAW_AGENT_ID: UUID, VAULT_ID: UUID });
  assert.deepEqual(cfg, { apiKey: 'ocv_abc', agentId: UUID, vaultId: UUID });
});

test('mask never reveals more than 4 characters', () => {
  const key = 'AIza' + 'x'.repeat(35); // obviously fake, same length as a real Gemini key
  const m = mask(key);
  assert.ok(!m.includes(key.slice(4, 10)));
  assert.equal(m, 'AIza****(39 chars)');
  assert.equal(mask('short'), '****');
});
