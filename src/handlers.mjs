// Command handlers. Pure functions of (ctx, deps) so they can be tested without Telegram.

import { validateGeminiKey, validateQuestion } from './validate.mjs';
import { GeminiError } from './gemini.mjs';
import { OneClawError } from './oneclaw.mjs';

export const KEY_TTL_MS = 5 * 60_000;
const TELEGRAM_MAX = 4096;

export const userKeyPath = (telegramId) => `users/${telegramId}/gemini`;

/**
 * In-memory cache of user keys and key existence, so repeated /ask and /status
 * calls do not spend 1Claw quota. Concurrent lookups for one user share one request.
 */
export function createKeyStore({ vault, ttlMs = KEY_TTL_MS, now = Date.now }) {
  // id -> { value, exp }. value: string = key, null = known absent, undefined = present but not fetched.
  const keys = new Map();
  const inflight = new Map();

  const fresh = (id) => {
    const e = keys.get(id);
    return e && e.exp > now() ? e : null;
  };

  return {
    async get(id) {
      const hit = fresh(id);
      if (hit && hit.value !== undefined) return hit.value;
      if (inflight.has(id)) return inflight.get(id);
      const p = vault
        .getSecret(userKeyPath(id))
        .then((value) => {
          keys.set(id, { value, exp: now() + ttlMs });
          return value;
        })
        .finally(() => inflight.delete(id));
      inflight.set(id, p);
      return p;
    },
    async exists(id) {
      const hit = fresh(id);
      if (hit) return hit.value !== null;
      const found = await vault.hasSecret(userKeyPath(id));
      keys.set(id, { value: found ? undefined : null, exp: now() + ttlMs });
      return found;
    },
    async set(id, value) {
      await vault.putSecret(userKeyPath(id), value, { source: 'telegram-bot' });
      keys.set(id, { value, exp: now() + ttlMs });
    },
    async remove(id) {
      const existed = await vault.deleteSecret(userKeyPath(id));
      keys.set(id, { value: null, exp: now() + ttlMs });
      return existed;
    },
    forget(id) {
      keys.delete(id);
    },
  };
}

function vaultErrorMessage(err) {
  if (err instanceof OneClawError) {
    if (err.type?.includes('resource_limit')) return 'The bot\'s vault is full (plan limit). Ask the operator.';
    if (err.status === 402) return 'The bot\'s 1Claw monthly quota is used up. Try again next month.';
    if (err.status === 403) return 'The bot is not allowed to access the vault for this action. Ask the operator.';
  }
  return 'The key vault is unavailable right now. Please try again later.';
}

export function createHandlers({ keys, ask, limits, log }) {
  const limited = async (ctx, limiter) => {
    const wait = limiter.check(String(ctx.from.id));
    if (wait) await ctx.reply(`Slow down. Try again in ${wait}s.`);
    return wait > 0;
  };

  return {
    async start(ctx) {
      await ctx.reply(
        'Hi! I answer questions with Gemini using your own API key, stored in a 1Claw vault.\n\n' +
          '/setkey <key> - store your Gemini key (your message is deleted)\n' +
          '/ask <question> - ask Gemini\n' +
          '/status - check whether a key is stored\n' +
          '/removekey - delete your key',
      );
    },

    async setkey(ctx) {
      // 1. Delete the message holding the key before anything else.
      let deleted = true;
      try {
        await ctx.deleteMessage();
      } catch {
        deleted = false;
      }
      const id = ctx.from.id;

      if (ctx.chat.type !== 'private') {
        await ctx.reply(
          'For safety, /setkey only works in a private chat with me. ' +
            'Your key was posted in a group, so revoke it in Google AI Studio and create a new one.',
        );
        return;
      }
      if (!deleted) log.warn(`could not delete /setkey message for user ${id}`);
      if (await limited(ctx, limits.setkey)) return;

      const v = validateGeminiKey(ctx.match);
      if (!v.ok) return void (await ctx.reply(v.error));

      try {
        await keys.set(id, v.value);
        log.ok(`stored key for user ${id}`);
        await ctx.reply(
          `Key saved to the vault.${deleted ? ' Your message was deleted.' : ' I could not delete your message, please delete it yourself.'}`,
        );
      } catch (err) {
        log.error(`setkey failed for user ${id}: ${err.message}`);
        await ctx.reply(vaultErrorMessage(err));
      }
    },

    async ask(ctx) {
      const id = ctx.from.id;
      if (await limited(ctx, limits.ask)) return;
      const v = validateQuestion(ctx.match);
      if (!v.ok) return void (await ctx.reply(v.error));

      let apiKey;
      try {
        apiKey = await keys.get(id);
      } catch (err) {
        log.error(`key fetch failed for user ${id}: ${err.message}`);
        return void (await ctx.reply(vaultErrorMessage(err)));
      }
      if (!apiKey) return void (await ctx.reply('No key stored. Use /setkey <your Gemini API key> first.'));

      await ctx.replyWithChatAction?.('typing').catch(() => {});
      try {
        const answer = await ask({ apiKey, question: v.value });
        await ctx.reply(answer.slice(0, TELEGRAM_MAX) || '(empty answer)');
      } catch (err) {
        log.warn(`gemini error for user ${id}: ${err.message}`);
        if (err instanceof GeminiError && err.kind === 'auth') {
          keys.forget(id);
          return void (await ctx.reply('Gemini rejected your key. Set a new one with /setkey.'));
        }
        if (err instanceof GeminiError && err.kind === 'quota') {
          return void (await ctx.reply('Your Gemini quota or rate limit was hit. Try again later.'));
        }
        await ctx.reply('Gemini could not answer right now. Please try again later.');
      }
    },

    async removekey(ctx) {
      const id = ctx.from.id;
      if (await limited(ctx, limits.manage)) return;
      try {
        const existed = await keys.remove(id);
        log.ok(`removekey for user ${id} (existed: ${existed})`);
        await ctx.reply(existed ? 'Your key was deleted from the vault.' : 'You had no key stored.');
      } catch (err) {
        log.error(`removekey failed for user ${id}: ${err.message}`);
        await ctx.reply(vaultErrorMessage(err));
      }
    },

    async status(ctx) {
      const id = ctx.from.id;
      if (await limited(ctx, limits.manage)) return;
      try {
        const has = await keys.exists(id);
        await ctx.reply(has ? 'A Gemini key is stored for you.' : 'No key stored. Use /setkey <key>.');
      } catch (err) {
        log.error(`status failed for user ${id}: ${err.message}`);
        await ctx.reply(vaultErrorMessage(err));
      }
    },
  };
}
