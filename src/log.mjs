// Colored terminal output, banner, and secret/identifier masking. No dependencies.

import { createHmac, randomBytes } from 'node:crypto';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const code = (n) => (s) => (useColor ? `\x1b[${n}m${s}\x1b[0m` : String(s));

export const c = {
  red: code('31;1'),
  white: code('97;1'),
  green: code('32'),
  yellow: code('33'),
  cyan: code('36'),
  gray: code('90'),
  bold: code('1'),
};

const ONE = [' _ ', '/ |', '| |', '| |', '|_|'];
const CLAW = [
  '  ____ _                ',
  ' / ___| | __ ___      __',
  '| |   | |/ _` \\ \\ /\\ / /',
  '| |___| | (_| |\\ V  V / ',
  ' \\____|_|\\__,_| \\_/\\_/  ',
];

export function banner() {
  const art = ONE.map((one, i) => `  ${c.red(one)} ${c.white(CLAW[i])}`).join('\n');
  return `\n${art}\n  ${c.gray('Telegram x Gemini, keys kept in the 1Claw vault')}\n`;
}

/** Mask a secret for display: keeps a short prefix and the length only. */
export function mask(value) {
  if (typeof value !== 'string' || value.length === 0) return '(empty)';
  if (value.length <= 8) return '****';
  return `${value.slice(0, 4)}****(${value.length} chars)`;
}

/** Mask a UUID-style identifier: keeps the first segment only. */
export function maskId(id) {
  const s = String(id ?? '');
  return s.length > 8 ? `${s.slice(0, 8)}-****` : '****';
}

// Random per-process salt: tags correlate log lines within one run but cannot be
// reversed to a Telegram ID (a plain hash of a 10-digit number is brute-forceable).
const SALT = randomBytes(16);

/** Pseudonymous tag for a Telegram user ID, e.g. u-3fa9c012. */
export function userTag(id) {
  return `u-${createHmac('sha256', SALT).update(String(id)).digest('hex').slice(0, 8)}`;
}

/** Redact Telegram bot tokens, and replace Telegram IDs in user secret paths and "user <id>" phrases. */
export function scrub(text) {
  return String(text)
    .replace(/bot\d+:[A-Za-z0-9_-]{30,}/g, 'bot<redacted>')
    .replace(/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, '<redacted>')
    .replace(/users\/(\d+)\//g, (_, id) => `users/${userTag(id)}/`)
    .replace(/\buser (\d+)\b/g, (_, id) => `user ${userTag(id)}`);
}

/**
 * One-line, scrubbed description of an error. Never prints stack traces or nested
 * request URLs (grammY's HttpError wraps a fetch error whose URL holds the bot token).
 */
export function describeError(err) {
  const base = err?.description || err?.message || String(err);
  const code = err?.error?.code || err?.cause?.code || err?.code;
  return scrub(code ? `${base} (${code})` : base);
}

const stamp = () => c.gray(new Date().toISOString().slice(11, 19));
const clean = (args) => args.map((a) => (typeof a === 'string' ? scrub(a) : a));

export const log = {
  info: (...a) => console.log(stamp(), c.cyan('info'), ...clean(a)),
  ok: (...a) => console.log(stamp(), c.green(' ok '), ...clean(a)),
  warn: (...a) => console.warn(stamp(), c.yellow('warn'), ...clean(a)),
  error: (...a) => console.error(stamp(), c.red('err '), ...clean(a)),
};
