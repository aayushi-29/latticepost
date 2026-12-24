import { fromB64, toB64, toHex, utf8, fromUtf8, FormatError } from './encoding.js';
import { sha256 } from './suite.js';

export const ARMOR_BEGIN = '-----BEGIN LATTICEPOST PQ MESSAGE-----';
export const ARMOR_END = '-----END LATTICEPOST PQ MESSAGE-----';
export const MAX_ARMORED_BYTES = 40 * 1024 * 1024;

/** ASCII armour that survives Gmail/Outlook line wrapping. A SHA-256 checksum catches transport corruption early. */
export function armor(json: string, comment = 'Encrypted with LatticePost post-quantum E2E. Open it in LatticePost to read.'): string {
  const raw = utf8(json);
  const b64 = toB64(raw).match(/.{1,64}/g) ?? [''];
  const sum = toHex(sha256(raw)).slice(0, 16);
  return [comment, '', ARMOR_BEGIN, `Checksum: ${sum}`, '', ...b64, ARMOR_END, ''].join('\n');
}

export const looksArmored = (text: string | undefined | null) => !!text && text.includes(ARMOR_BEGIN) && text.includes(ARMOR_END);

export function dearmor(text: string): string {
  if (typeof text !== 'string' || text.length > MAX_ARMORED_BYTES) throw new FormatError('message missing or too large');
  const s = text.replace(/\r\n?/g, '\n');
  const a = s.indexOf(ARMOR_BEGIN), b = s.indexOf(ARMOR_END);
  if (a < 0 || b < a) throw new FormatError('no LatticePost PQ armour found');
  const lines = s.slice(a + ARMOR_BEGIN.length, b).split('\n').map((l) => l.trim().replace(/^(>\s?)+/, '').trim());
  let sum = '';
  const body: string[] = [];
  for (const l of lines) {
    if (!l) continue;
    const m = l.match(/^Checksum:\s*([0-9a-f]{16})$/i);
    if (m) { sum = m[1].toLowerCase(); continue; }
    body.push(l); // only base64; reply quoting ('> ') was stripped above so a quoted copy still opens
  }
  const raw = fromB64(body.join(''));
  if (!sum || toHex(sha256(raw)).slice(0, 16) !== sum) throw new FormatError('armour checksum mismatch (message was altered or truncated in transit)');
  return fromUtf8(raw);
}

