// Colored terminal output, banner, and secret masking. No dependencies.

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

const stamp = () => c.gray(new Date().toISOString().slice(11, 19));

export const log = {
  info: (...a) => console.log(stamp(), c.cyan('info'), ...a),
  ok: (...a) => console.log(stamp(), c.green(' ok '), ...a),
  warn: (...a) => console.warn(stamp(), c.yellow('warn'), ...a),
  error: (...a) => console.error(stamp(), c.red('err '), ...a),
};
