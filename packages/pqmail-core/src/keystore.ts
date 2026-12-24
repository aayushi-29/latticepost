import { scrypt } from '@noble/hashes/scrypt.js';
import { aeadOpen, aeadSeal, randomBytes } from './suite.js';
import { canonicalJson, fromB64, fromUtf8, toB64, utf8 } from './encoding.js';
import { BadPassphraseError, FormatError } from './errors.js';
import type { SecretIdentity } from './identity.js';

export interface SealedKeyFile {
  v: 1;
  kdf: { alg: 'scrypt'; N: number; r: number; p: number; salt: string };
  iv: string;
  ct: string;
}

export interface KdfParams { N: number; r: number; p: number }
/** ~64 MiB of memory; slow enough to resist offline guessing, fast enough for a browser unlock. */
export const DEFAULT_KDF: KdfParams = { N: 2 ** 16, r: 8, p: 1 };

const AAD = utf8('latticepost-keyfile-v1');

/** Encrypt the secret identity at rest with a passphrase (scrypt -> AES-256-GCM). */
export function sealSecret(secret: SecretIdentity, passphrase: string, params: KdfParams = DEFAULT_KDF): SealedKeyFile {
  if (!passphrase || passphrase.length < 8) throw new FormatError('passphrase must be at least 8 characters');
  const salt = randomBytes(16);
  const key = scrypt(utf8(passphrase.normalize('NFKC')), salt, { ...params, dkLen: 32 });
  const { iv, ct } = aeadSeal(key, utf8(canonicalJson(secret)), AAD);
  key.fill(0);
  return { v: 1, kdf: { alg: 'scrypt', ...params, salt: toB64(salt) }, iv: toB64(iv), ct: toB64(ct) };
}

export function openSecret(file: SealedKeyFile, passphrase: string): SecretIdentity {
  if (!file || file.v !== 1 || file.kdf?.alg !== 'scrypt') throw new FormatError('unknown key file format');
  const { N, r, p } = file.kdf;
  if (N > 2 ** 20 || r > 32 || p > 4) throw new FormatError('refusing oversized KDF parameters');
  const key = scrypt(utf8(passphrase.normalize('NFKC')), fromB64(file.kdf.salt), { N, r, p, dkLen: 32 });
  try {
    return JSON.parse(fromUtf8(aeadOpen(key, fromB64(file.iv), fromB64(file.ct), AAD))) as SecretIdentity;
  } catch {
    throw new BadPassphraseError();
  } finally {
    key.fill(0);
  }
}
