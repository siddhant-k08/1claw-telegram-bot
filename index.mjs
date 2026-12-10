// Entry point: node --env-file=.env index.mjs  (or: npm start)

import { Bot } from 'grammy';
import { loadConfig, ConfigError } from './src/config.mjs';
import { createOneClaw } from './src/oneclaw.mjs';
import { askGemini } from './src/gemini.mjs';
import { createRateLimiter } from './src/ratelimit.mjs';
import { createKeyStore, createHandlers } from './src/handlers.mjs';
import { banner, c, describeError, log, mask, maskId } from './src/log.mjs';

const TELEGRAM_TOKEN_PATH = 'bot/telegram-token';

console.log(banner());

let config;
try {
  config = loadConfig();
} catch (err) {
  if (err instanceof ConfigError) {
    log.error(err.message);
    process.exit(1);
  }
  throw err;
}

log.info(`agent ${c.bold(maskId(config.agentId))}  vault ${c.bold(maskId(config.vaultId))}  key ${mask(config.apiKey)}`);

const vault = createOneClaw(config);

function printCounter() {
  const { total, byOp, quotaUsed } = vault.stats;
  const parts = Object.entries(byOp).map(([op, n]) => `${op}=${n}`).join(' ') || 'none';
  console.log(
    `\n  ${c.red('1')}${c.white('Claw')} requests this run: ${c.bold(total)}  (${parts})` +
      (quotaUsed ? `  |  month-to-date per API: ${c.bold(quotaUsed)}` : ''),
  );
}

let shuttingDown = false;
async function shutdown(code = 0, bot) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await bot?.stop();
  } catch {
    /* already stopped */
  }
  printCounter();
  process.exit(code);
}

// The Telegram token lives in the vault too; fetch it once and keep it in memory.
let telegramToken;
try {
  telegramToken = await vault.getSecret(TELEGRAM_TOKEN_PATH);
} catch (err) {
  log.error(`could not read ${TELEGRAM_TOKEN_PATH} from 1Claw: ${describeError(err)}`);
  await shutdown(1);
}
if (!telegramToken) {
  log.error(`secret ${TELEGRAM_TOKEN_PATH} not found in vault. Add it in the 1Claw dashboard (see README).`);
  await shutdown(1);
}
log.ok(`telegram token loaded from vault (${mask(telegramToken)})`);

const bot = new Bot(telegramToken);
telegramToken = null;

const handlers = createHandlers({
  keys: createKeyStore({ vault }),
  ask: askGemini,
  log,
  limits: {
    ask: createRateLimiter({ limit: 5, windowMs: 60_000 }),
    setkey: createRateLimiter({ limit: 3, windowMs: 10 * 60_000 }),
    manage: createRateLimiter({ limit: 5, windowMs: 60_000 }),
  },
});

bot.command(['start', 'help'], handlers.start);
bot.command('setkey', handlers.setkey);
bot.command('ask', handlers.ask);
bot.command('removekey', handlers.removekey);
bot.command('status', handlers.status);

bot.catch((err) => {
  log.error(`update ${err.ctx?.update?.update_id}: ${describeError(err.error)}`);
});

process.once('SIGINT', () => shutdown(0, bot));
process.once('SIGTERM', () => shutdown(0, bot));

// Last line of defense: never let Node print a raw stack trace (it can contain the bot token).
for (const event of ['unhandledRejection', 'uncaughtException']) {
  process.on(event, async (err) => {
    log.error(`fatal: ${describeError(err)}`);
    await shutdown(1, bot);
  });
}

// The command menu is cosmetic: a failure here must not stop the bot.
try {
  await bot.api.setMyCommands([
    { command: 'setkey', description: 'Store your Gemini API key (message is deleted)' },
    { command: 'ask', description: 'Ask Gemini a question' },
    { command: 'status', description: 'Check whether a key is stored' },
    { command: 'removekey', description: 'Delete your stored key' },
  ]);
} catch (err) {
  log.warn(`could not set the command menu: ${describeError(err)}`);
}

bot.start({
  onStart: (me) => log.ok(`bot @${me.username} is running. Press Ctrl+C to stop.`),
}).catch(async (err) => {
  log.error(`bot stopped: ${describeError(err)}. Check that this machine can reach api.telegram.org.`);
  await shutdown(1, bot);
});
