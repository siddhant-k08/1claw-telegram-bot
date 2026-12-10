import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskId, userTag, scrub, describeError } from '../src/log.mjs';

const UUID = 'abcdef12-3456-4789-8abc-def012345678';

test('maskId keeps only the first UUID segment', () => {
  assert.equal(maskId(UUID), 'abcdef12-****');
  assert.ok(!maskId(UUID).includes('3456'));
});

test('userTag is stable within a run and does not contain the id', () => {
  const tag = userTag(1234567890);
  assert.equal(tag, userTag('1234567890'));
  assert.notEqual(tag, userTag(1234567890));
  assert.match(tag, /^u-[0-9a-f]{8}$/);
  assert.ok(!tag.includes('6459'));
});

test('scrub replaces telegram ids in user secret paths and "user <id>" text', () => {
  const msg = scrub('1Claw read failed for users/1234567890/gemini (HTTP 403) for user 1234567890');
  assert.ok(!msg.includes('1234567890'));
  assert.ok(msg.includes(`users/${userTag(1234567890)}/gemini`));
  assert.ok(msg.includes(`user ${userTag(1234567890)}`));
});

test('scrub leaves other text alone', () => {
  assert.equal(scrub('bot @x is running'), 'bot @x is running');
});

const FAKE_TOKEN = '123456789:FAKE_TOKEN_FOR_TESTS_xxxxxxxxxxxxxxx';

test('scrub redacts Telegram bot tokens in URLs and text', () => {
  const msg = scrub(`request to https://api.telegram.org/bot${FAKE_TOKEN}/setMyCommands failed; raw ${FAKE_TOKEN}`);
  assert.ok(!msg.includes('FAKE_TOKEN'));
  assert.ok(msg.includes('https://api.telegram.org/bot<redacted>/setMyCommands'));
});

test('describeError gives a short scrubbed message with the network cause', () => {
  const err = new Error("Network request for 'setMyCommands' failed!");
  err.error = Object.assign(new Error(`request to https://api.telegram.org/bot${FAKE_TOKEN}/x failed`), {
    code: 'ETIMEDOUT',
  });
  assert.equal(describeError(err), "Network request for 'setMyCommands' failed! (ETIMEDOUT)");
});
