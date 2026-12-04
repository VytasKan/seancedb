import { randomInt } from 'node:crypto';
const DIGITS = '23456789'; // no 0/1 to avoid confusion with O/I
const DIGIT_COUNT = 4;
/** `WORD-NNNN` from a CSPRNG (spec 06-legend-templates Req 3.2). */
export function generateJoinCode(word: string): string {
  let n = '';
  for (let i = 0; i < DIGIT_COUNT; i++) n += DIGITS[randomInt(DIGITS.length)];
  return `${word}-${n}`;
}
/** Uppercases and trims; strips inner whitespace. Returns null if it cannot be a code. */
export function normaliseJoinCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{3,12}-\d{4}$/.test(code) ? code : null;
}
