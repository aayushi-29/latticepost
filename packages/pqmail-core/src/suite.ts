import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { utf8 } from './encoding.js';

/**
 * The one and only cipher suite. It is named in every signed header, and a reader
 * rejects anything else, so there is no negotiation and no silent downgrade.
 *  - KEM: X-Wing (ML-KEM-768 + X25519, draft-connolly-cfrg-xwing-kem), hybrid so the
 *    message stays safe if either ML-KEM or X25519 is broken.
 *  - Signatures: ML-DSA-65 (FIPS 204) with a protocol context string.
 *  - Content: AES-256-GCM, keys derived with HKDF-SHA256.
 */
export const SUITE = 'QMPQ1-XWING768-MLDSA65-AES256GCM-HKDFSHA256';
export const VERSION = 1;
export const SIG_CONTEXT = utf8('latticepost-pq-v1');

export const kem = ml_kem768_x25519;
export const dsa = ml_dsa65;
export { sha256, randomBytes };

export const kdf = (ikm: Uint8Array, salt: Uint8Array, info: string | Uint8Array, len = 32) =>
  hkdf(sha256, ikm, salt, typeof info === 'string' ? utf8(info) : info, len);

export function aeadSeal(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array) {
  const iv = randomBytes(12);
  return { iv, ct: gcm(key, iv, aad).encrypt(plaintext) };
}

export function aeadOpen(key: Uint8Array, iv: Uint8Array, ct: Uint8Array, aad: Uint8Array): Uint8Array {
  return gcm(key, iv, aad).decrypt(ct);
}

export const signBytes = (msg: Uint8Array, dsaSeed: Uint8Array) =>
  dsa.sign(msg, dsa.keygen(dsaSeed).secretKey, { context: SIG_CONTEXT });

export const verifyBytes = (sig: Uint8Array, msg: Uint8Array, pk: Uint8Array): boolean => {
  try { return dsa.verify(sig, msg, pk, { context: SIG_CONTEXT }); } catch { return false; }
};
