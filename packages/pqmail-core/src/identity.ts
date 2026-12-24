import { canonicalJson, fromB64, normEmail, toB64, toHex, utf8, FormatError } from './encoding.js';
import { SignatureError } from './errors.js';
import { dsa, kem, randomBytes, sha256, signBytes, verifyBytes, SUITE } from './suite.js';

/** A signed, medium-term KEM key. Mail encrypted to it can no longer be read once its secret is deleted (forward secrecy). */
export interface SignedPrekey {
  id: string;
  kemPk: string;        // base64 X-Wing public key
  created: number;      // ms since epoch
  expires: number;      // ms since epoch
  sig: string;          // ML-DSA-65 by the identity key over prekeyStatement()
}

/** Everything a correspondent needs to send you mail. Safe to publish. */
export interface PublicBundle {
  v: 1;
  suite: string;
  email: string;
  sigPk: string;        // base64 ML-DSA-65 public key (long-term identity)
  kemPk: string;        // base64 X-Wing public key (long-term fallback when no prekey is valid)
  created: number;
  selfSig: string;      // ML-DSA-65 over identityStatement()
  prekeys: SignedPrekey[];
}

/** Private half. Never leaves the user's device unencrypted (see keystore.ts). */
export interface SecretIdentity {
  v: 1;
  email: string;
  dsaSeed: string;      // base64 32-byte ML-DSA-65 seed
  kemSk: string;        // base64 32-byte X-Wing secret seed
  prekeySecrets: Record<string, string>; // prekey id -> base64 X-Wing secret seed
}

const identityStatement = (b: Pick<PublicBundle, 'email' | 'sigPk' | 'kemPk' | 'created' | 'suite'>) =>
  utf8(canonicalJson({ t: 'latticepost-identity', suite: b.suite, email: b.email, sigPk: b.sigPk, kemPk: b.kemPk, created: b.created }));

const prekeyStatement = (email: string, identityFp: string, p: Omit<SignedPrekey, 'sig'>) =>
  utf8(canonicalJson({ t: 'latticepost-prekey', email, identityFp, id: p.id, kemPk: p.kemPk, created: p.created, expires: p.expires }));

/** SHA-256 over the signed identity statement, hex. This is what users compare out-of-band. */
export function fingerprint(b: Pick<PublicBundle, 'email' | 'sigPk' | 'kemPk' | 'created' | 'suite'>): string {
  return toHex(sha256(identityStatement(b)));
}

/** Human-comparable safety number: first 160 bits of the fingerprint in groups of 4 hex digits. */
export const safetyNumber = (fp: string) => fp.slice(0, 40).toUpperCase().match(/.{4}/g)!.join(' ');

export function generateIdentity(email: string, now = Date.now()): { bundle: PublicBundle; secret: SecretIdentity } {
  email = normEmail(email);
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new FormatError('invalid email address');
  const dsaSeed = randomBytes(32);
  const sigPk = toB64(dsa.keygen(dsaSeed).publicKey);
  const k = kem.keygen();
  const partial = { v: 1 as const, suite: SUITE, email, sigPk, kemPk: toB64(k.publicKey), created: now };
  const selfSig = toB64(signBytes(identityStatement(partial), dsaSeed));
  return {
    bundle: { ...partial, selfSig, prekeys: [] },
    secret: { v: 1, email, dsaSeed: toB64(dsaSeed), kemSk: toB64(k.secretKey), prekeySecrets: {} },
  };
}

/**
 * Create a new signed prekey and add it to the bundle. Old prekeys past `expires`
 * are dropped from the bundle; their secrets stay until `pruneExpiredPrekeySecrets`
 * so mail already in flight can still be read.
 */
export function rotatePrekey(bundle: PublicBundle, secret: SecretIdentity, ttlMs = 7 * 24 * 3600e3, now = Date.now()) {
  const k = kem.keygen();
  const id = toHex(randomBytes(8));
  const fp = fingerprint(bundle);
  const p = { id, kemPk: toB64(k.publicKey), created: now, expires: now + ttlMs };
  const sig = toB64(signBytes(prekeyStatement(bundle.email, fp, p), fromB64(secret.dsaSeed)));
  const prekeys = [...bundle.prekeys.filter((x) => x.expires > now), { ...p, sig }];
  return {
    bundle: { ...bundle, prekeys },
    secret: { ...secret, prekeySecrets: { ...secret.prekeySecrets, [id]: toB64(k.secretKey) } },
    prekeyId: id,
  };
}

/** Delete prekey secrets that expired more than `graceMs` ago. After this, mail sent to them is unreadable by design. */
export function pruneExpiredPrekeySecrets(bundle: PublicBundle, secret: SecretIdentity, graceMs = 7 * 24 * 3600e3, now = Date.now(), expiredIds?: Record<string, number>): SecretIdentity {
  const expiry: Record<string, number> = { ...(expiredIds || {}) };
  for (const p of bundle.prekeys) expiry[p.id] = p.expires;
  const keep: Record<string, string> = {};
  for (const [id, sk] of Object.entries(secret.prekeySecrets)) {
    const exp = expiry[id];
    if (exp !== undefined && exp + graceMs > now) keep[id] = sk;
  }
  return { ...secret, prekeySecrets: keep };
}

/** Explicitly forget one prekey secret (e.g. user-initiated "burn" for forward secrecy). */
export function forgetPrekey(secret: SecretIdentity, id: string): SecretIdentity {
  const { [id]: _gone, ...rest } = secret.prekeySecrets;
  return { ...secret, prekeySecrets: rest };
}

/** Verify a bundle's self-signature and structure. Returns the bundle with only validly signed prekeys kept. */
export function verifyBundle(b: unknown): PublicBundle {
  const x = b as PublicBundle;
  if (!x || x.v !== 1 || x.suite !== SUITE || typeof x.email !== 'string' || typeof x.sigPk !== 'string' ||
      typeof x.kemPk !== 'string' || typeof x.created !== 'number' || typeof x.selfSig !== 'string' || !Array.isArray(x.prekeys)) {
    throw new FormatError('malformed public key bundle');
  }
  if (x.email !== normEmail(x.email)) throw new FormatError('bundle email must be normalised');
  const sigPk = fromB64(x.sigPk);
  if (sigPk.length !== dsa.lengths.publicKey) throw new FormatError('bad ML-DSA public key length');
  if (fromB64(x.kemPk).length !== kem.lengths.publicKey) throw new FormatError('bad X-Wing public key length');
  if (!verifyBytes(fromB64(x.selfSig), identityStatement(x), sigPk)) throw new SignatureError('bundle self-signature is invalid');
  const fp = fingerprint(x);
  const prekeys = x.prekeys.filter((p) =>
    p && typeof p.id === 'string' && typeof p.kemPk === 'string' && typeof p.sig === 'string' &&
    typeof p.created === 'number' && typeof p.expires === 'number' &&
    fromB64(p.kemPk).length === kem.lengths.publicKey &&
    verifyBytes(fromB64(p.sig), prekeyStatement(x.email, fp, p), sigPk));
  return { v: 1, suite: x.suite, email: x.email, sigPk: x.sigPk, kemPk: x.kemPk, created: x.created, selfSig: x.selfSig, prekeys };
}

/** Pick the key a sender should encrypt to: the newest unexpired signed prekey, else the long-term KEM key. */
export function selectRecipientKey(b: PublicBundle, now = Date.now()): { ref: string; pk: Uint8Array } {
  const live = b.prekeys.filter((p) => p.created <= now + 5 * 60e3 && p.expires > now).sort((a, c) => c.created - a.created);
  if (live.length) return { ref: 'prekey:' + live[0].id, pk: fromB64(live[0].kemPk) };
  return { ref: 'identity', pk: fromB64(b.kemPk) };
}

export function publicFromSecret(secret: SecretIdentity) {
  return { sigPk: dsa.keygen(fromB64(secret.dsaSeed)).publicKey };
}

export const _internal = { identityStatement, prekeyStatement };
