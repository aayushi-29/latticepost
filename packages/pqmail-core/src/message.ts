import { gcm } from '@noble/ciphers/aes.js';
import { armor, dearmor } from './armor.js';
import { canonicalJson, concat, fromB64, fromUtf8, normEmail, toB64, toHex, utf8, FormatError } from './encoding.js';
import { DecryptionError, NotARecipientError, PrekeyUnavailableError, ReplayError, SenderKeyMismatchError, SignatureError, UnsupportedSuiteError } from './errors.js';
import { fingerprint, selectRecipientKey, verifyBundle, type PublicBundle, type SecretIdentity } from './identity.js';
import { aeadOpen, aeadSeal, kdf, kem, randomBytes, sha256, signBytes, verifyBytes, SUITE, VERSION } from './suite.js';

export interface Attachment { name: string; type: string; data: Uint8Array }
export interface PlainMail { subject: string; body: string; attachments?: Attachment[] }

interface RecipientEntry { email: string; fp: string; key: string; kemCt: string; iv: string; wrapped: string }
interface Header {
  msgId: string; date: number;
  from: { email: string; fp: string };
  to: string[];          // visible recipients (the sender's self-copy is not listed)
  rcpts: RecipientEntry[];
  bodyIv: string;
}
interface Envelope { v: number; suite: string; hdr: Header; ct: string; sig: string }

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const CLOCK_SKEW_MS = 10 * 60e3;

const wrapInfo = (msgId: string, r: Pick<RecipientEntry, 'email' | 'fp' | 'key'>, kemCt: Uint8Array) =>
  concat(utf8(canonicalJson({ t: 'latticepost-kek', suite: SUITE, msgId, email: r.email, fp: r.fp, key: r.key })), kemCt);
const wrapAad = (msgId: string, r: Pick<RecipientEntry, 'email' | 'fp' | 'key'>) =>
  utf8(canonicalJson({ t: 'latticepost-wrap', msgId, email: r.email, fp: r.fp, key: r.key }));
const headerHash = (h: Header) => sha256(utf8(canonicalJson(h)));
const sigInput = (h: Header, ct: Uint8Array) =>
  concat(utf8('latticepost-msg-sig-v1|' + SUITE + '|'), headerHash(h), sha256(ct));

/**
 * Encrypt and sign one email for several recipients (plus a copy for the sender's own Sent folder).
 * Subject, body and attachments are all inside the ciphertext; only addresses and fingerprints are visible.
 */
export function encryptMail(
  mail: PlainMail,
  sender: { bundle: PublicBundle; secret: SecretIdentity },
  recipients: PublicBundle[],
  opts: { now?: number; includeSelf?: boolean } = {},
): string {
  const now = opts.now ?? Date.now();
  if (!recipients.length) throw new FormatError('at least one recipient is required');
  const att = mail.attachments ?? [];
  const attBytes = att.reduce((n, a) => n + a.data.length, 0);
  if (attBytes > MAX_ATTACHMENT_BYTES) throw new FormatError('attachments exceed 20 MiB');

  const me = verifyBundle(sender.bundle);
  if (normEmail(me.email) !== normEmail(sender.secret.email)) throw new FormatError('sender bundle and secret do not match');
  const meFp = fingerprint(me);
  const msgId = toHex(randomBytes(16));
  const cek = randomBytes(32);

  const targets = recipients.map(verifyBundle);
  const to = [...new Set(targets.map((b) => normEmail(b.email)))];
  if (opts.includeSelf !== false && !targets.some((b) => fingerprint(b) === meFp)) targets.push(me);

  const rcpts: RecipientEntry[] = targets.map((b) => {
    const { ref, pk } = selectRecipientKey(b, now);
    const meta = { email: normEmail(b.email), fp: fingerprint(b), key: ref };
    const { cipherText, sharedSecret } = kem.encapsulate(pk);
    const kek = kdf(sharedSecret, utf8(msgId), wrapInfo(msgId, meta, cipherText));
    const { iv, ct } = aeadSeal(kek, cek, wrapAad(msgId, meta));
    kek.fill(0); sharedSecret.fill(0);
    return { ...meta, kemCt: toB64(cipherText), iv: toB64(iv), wrapped: toB64(ct) };
  });

  const bodyIvBytes = randomBytes(12);
  const hdr: Header = { msgId, date: now, from: { email: me.email, fp: meFp }, to, rcpts, bodyIv: toB64(bodyIvBytes) };
  const inner = canonicalJson({
    msgId, from: me.email, to, date: now,
    subject: String(mail.subject ?? ''), body: String(mail.body ?? ''),
    attachments: att.map((a) => ({ name: String(a.name), type: String(a.type || 'application/octet-stream'), data: toB64(a.data) })),
  });
  // body key is separated from the per-recipient wrapping key by HKDF
  const bodyKey = kdf(cek, utf8(msgId), 'latticepost-body-key');
  // The body IV is recorded in the header, so the header hash (used as AAD and signed) covers it.
  const ct = gcm(bodyKey, bodyIvBytes, headerHash(hdr)).encrypt(utf8(inner));
  bodyKey.fill(0); cek.fill(0);
  const sig = signBytes(sigInput(hdr, ct), fromB64(sender.secret.dsaSeed));
  const env: Envelope = { v: VERSION, suite: SUITE, hdr, ct: toB64(ct), sig: toB64(sig) };
  return armor(canonicalJson(env));
}


export interface DecryptedMail extends PlainMail {
  msgId: string;
  from: string;
  to: string[];
  date: number;
  senderFingerprint: string;
  signatureVerified: true;
  keyUsed: string;              // 'identity' or 'prekey:<id>'
  forwardSecret: boolean;       // true when a signed prekey (deletable) was used
}

export interface DecryptOptions {
  /** Return the sender's *pinned* bundle (e.g. from TofuDirectory). Never trust keys carried inside the message. */
  getSenderBundle: (email: string) => Promise<PublicBundle | undefined> | PublicBundle | undefined;
  /** The From address shown by the mail provider; must match the signed sender. */
  transportFrom?: string;
  /** Replay protection: return true if this msgId was already accepted. */
  seen?: (msgId: string) => boolean | Promise<boolean>;
  now?: number;
}

export function parseEnvelope(armored: string): Envelope {
  let env: Envelope;
  try { env = JSON.parse(dearmor(armored)); } catch (e) { throw e instanceof FormatError ? e : new FormatError('envelope is not valid JSON'); }
  if (!env || typeof env !== 'object') throw new FormatError('bad envelope');
  if (env.v !== VERSION || env.suite !== SUITE) throw new UnsupportedSuiteError(`unsupported version/suite ${env.v}/${env.suite}; refusing to downgrade`);
  const h = env.hdr;
  if (!h || typeof h.msgId !== 'string' || !/^[0-9a-f]{32}$/.test(h.msgId) || typeof h.date !== 'number' || !h.from ||
      typeof h.from.email !== 'string' || typeof h.from.fp !== 'string' || !Array.isArray(h.rcpts) || !Array.isArray(h.to) ||
      typeof h.bodyIv !== 'string' || typeof env.ct !== 'string' || typeof env.sig !== 'string') throw new FormatError('bad header');
  return env;
}

/** Peek at who sent a message without decrypting (to look up / pin their key first). */
export const peekSender = (armored: string) => { const e = parseEnvelope(armored); return { email: e.hdr.from.email, fingerprint: e.hdr.from.fp, msgId: e.hdr.msgId }; };

export async function decryptMail(armored: string, me: { bundle: PublicBundle; secret: SecretIdentity }, opts: DecryptOptions): Promise<DecryptedMail> {
  const env = parseEnvelope(armored);
  const h = env.hdr;
  const now = opts.now ?? Date.now();

  // 1. Authenticate the sender against a key we already trust, *before* touching ciphertext.
  const pinned = await opts.getSenderBundle(normEmail(h.from.email));
  if (!pinned) throw new SenderKeyMismatchError(`no trusted key on file for ${h.from.email}`);
  const sb = verifyBundle(pinned);
  if (normEmail(sb.email) !== normEmail(h.from.email) || fingerprint(sb) !== h.from.fp) {
    throw new SenderKeyMismatchError(`message claims key ${h.from.fp.slice(0, 16)}… for ${h.from.email}, which is not the pinned key`);
  }
  if (opts.transportFrom && normEmail(opts.transportFrom) !== normEmail(h.from.email)) {
    throw new SenderKeyMismatchError(`mail From (${normEmail(opts.transportFrom)}) does not match the signed sender (${h.from.email})`);
  }
  const ct = fromB64(env.ct);
  if (!verifyBytes(fromB64(env.sig), sigInput(h, ct), fromB64(sb.sigPk))) throw new SignatureError('ML-DSA-65 signature check failed: message was forged or tampered with');
  if (h.date > now + CLOCK_SKEW_MS) throw new FormatError('message is dated in the future');
  if (opts.seen && await opts.seen(h.msgId)) throw new ReplayError('this message was already processed (possible replay)');

  // 2. Find our wrapped key.
  const myFp = fingerprint(verifyBundle(me.bundle));
  const entry = h.rcpts.find((r) => r.fp === myFp && normEmail(r.email) === normEmail(me.secret.email));
  if (!entry) throw new NotARecipientError('this message was not encrypted to your key');
  let sk: Uint8Array;
  if (entry.key === 'identity') sk = fromB64(me.secret.kemSk);
  else if (entry.key.startsWith('prekey:')) {
    const s = me.secret.prekeySecrets[entry.key.slice(7)];
    if (!s) throw new PrekeyUnavailableError('the prekey this message used has been deleted (forward secrecy) or never existed on this device');
    sk = fromB64(s);
  } else throw new FormatError('unknown key reference');

  // 3. Decapsulate, unwrap, decrypt.
  let inner: any;
  try {
    const kemCt = fromB64(entry.kemCt);
    const ss = kem.decapsulate(kemCt, sk);
    const kek = kdf(ss, utf8(h.msgId), wrapInfo(h.msgId, entry, kemCt));
    const cek = aeadOpen(kek, fromB64(entry.iv), fromB64(entry.wrapped), wrapAad(h.msgId, entry));
    const bodyKey = kdf(cek, utf8(h.msgId), 'latticepost-body-key');
    inner = JSON.parse(fromUtf8(aeadOpen(bodyKey, fromB64(h.bodyIv), ct, headerHash(h))));
    ss.fill(0); kek.fill(0); cek.fill(0); bodyKey.fill(0);
  } catch {
    throw new DecryptionError('could not decrypt (wrong key or corrupted message)');
  }
  // 4. The signed inner envelope must agree with the outer header.
  if (inner.msgId !== h.msgId || normEmail(inner.from) !== normEmail(h.from.email) || inner.date !== h.date ||
      canonicalJson(inner.to) !== canonicalJson(h.to)) throw new FormatError('inner and outer headers disagree');
  return {
    msgId: h.msgId, from: h.from.email, to: h.to, date: h.date,
    subject: inner.subject, body: inner.body,
    attachments: (inner.attachments || []).map((a: any) => ({ name: a.name, type: a.type, data: fromB64(a.data) })),
    senderFingerprint: h.from.fp, signatureVerified: true,
    keyUsed: entry.key, forwardSecret: entry.key !== 'identity',
  };
}

