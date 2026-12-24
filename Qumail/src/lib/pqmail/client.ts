/**
 * Browser side of LatticePost's post-quantum end-to-end mode.
 * Keys are generated, stored (passphrase-sealed) and used only in the browser.
 * The backend only ever sees public key bundles and already-encrypted armoured text.
 */
import {
  generateIdentity, rotatePrekey, pruneExpiredPrekeySecrets, sealSecret, openSecret, fingerprint, safetyNumber,
  encryptMail, decryptMail, peekSender, looksArmored, TofuDirectory, normEmail, verifyBundle,
  type PublicBundle, type SecretIdentity, type SealedKeyFile, type PinRecord, type PinStorage, type DecryptedMail, type Attachment,
} from 'pqmail-core';
import API from '@/utils/axios';

export { looksArmored, safetyNumber };
export type { DecryptedMail };

const PREKEY_TTL = 7 * 24 * 3600e3;
const ROTATE_AFTER = 3 * 24 * 3600e3;
const GRACE = 14 * 24 * 3600e3;

const k = (kind: string, email: string) => `latticepost.pq.${kind}.${normEmail(email)}`;
const load = <T,>(key: string): T | undefined => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : undefined; } catch { return undefined; } };
const save = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

class LocalPinStorage implements PinStorage {
  constructor(private owner: string) {}
  private all() { return load<Record<string, PinRecord>>(k('pins', this.owner)) ?? {}; }
  get(email: string) { return this.all()[email]; }
  set(email: string, rec: PinRecord) { save(k('pins', this.owner), { ...this.all(), [email]: rec }); }
  list() { return Object.values(this.all()); }
}

// Unlocked keys live only in memory for this tab.
let unlocked: { email: string; bundle: PublicBundle; secret: SecretIdentity; passphrase: string } | null = null;

export const hasIdentity = (email: string) => !!load<SealedKeyFile>(k('keyfile', email));
export const isUnlocked = (email: string) => !!unlocked && unlocked.email === normEmail(email);
export const myBundle = (email: string) => load<PublicBundle>(k('bundle', email));
export const mySafetyNumber = (email: string) => { const b = myBundle(email); return b ? safetyNumber(fingerprint(b)) : null; };
export const lock = () => { unlocked = null; };
export const pins = (owner: string) => new LocalPinStorage(owner).list();

function persist(email: string, bundle: PublicBundle, secret: SecretIdentity, passphrase: string) {
  // remember expiry of every prekey we ever had, so expired secrets can be pruned later
  const exp = load<Record<string, number>>(k('prekeyExpiry', email)) ?? {};
  for (const p of bundle.prekeys) exp[p.id] = p.expires;
  save(k('prekeyExpiry', email), exp);
  save(k('bundle', email), bundle);
  save(k('keyfile', email), sealSecret(secret, passphrase));
  unlocked = { email: normEmail(email), bundle, secret, passphrase };
}

async function publish(bundle: PublicBundle, replaceIdentity = false) {
  await API.put('/keys/me', { bundle, replaceIdentity });
}

/** First-time setup: create the identity + first prekey, seal it, publish the public half. */
export async function createIdentity(email: string, passphrase: string, opts: { replaceIdentity?: boolean } = {}) {
  let { bundle, secret } = generateIdentity(email);
  ({ bundle, secret } = rotatePrekey(bundle, secret, PREKEY_TTL));
  persist(email, bundle, secret, passphrase);
  await publish(bundle, opts.replaceIdentity);
  return safetyNumber(fingerprint(bundle));
}

/** Unlock with the passphrase; rotates the prekey if it is old and deletes expired prekey secrets (forward secrecy). */
export async function unlock(email: string, passphrase: string) {
  const file = load<SealedKeyFile>(k('keyfile', email));
  const bundle = myBundle(email);
  if (!file || !bundle) throw new Error('No post-quantum keys on this device yet');
  let secret = openSecret(file, passphrase);
  let b = bundle;
  const now = Date.now();
  const newest = Math.max(0, ...b.prekeys.map((p) => p.created));
  if (!b.prekeys.some((p) => p.expires > now) || now - newest > ROTATE_AFTER) {
    ({ bundle: b, secret } = rotatePrekey(b, secret, PREKEY_TTL, now));
    await publish(b).catch(() => { /* offline: publish next time */ });
  }
  secret = pruneExpiredPrekeySecrets(b, secret, GRACE, now, load<Record<string, number>>(k('prekeyExpiry', email)));
  persist(email, b, secret, passphrase);
  return safetyNumber(fingerprint(b));
}

/** Fetch a correspondent's bundle from the directory and pin it (TOFU). Throws KeyChangedError on a changed key. */
export async function fetchAndPin(owner: string, email: string, opts: { acceptChange?: boolean } = {}): Promise<PinRecord> {
  const dir = new TofuDirectory(new LocalPinStorage(owner));
  const res = await API.get(`/keys/${encodeURIComponent(normEmail(email))}`);
  return dir.pin(verifyBundle(res.data.bundle), opts);
}

export async function markVerified(owner: string, email: string, fp: string) {
  await new TofuDirectory(new LocalPinStorage(owner)).markVerified(email, fp);
}

function requireUnlocked(email: string) {
  if (!unlocked || unlocked.email !== normEmail(email)) throw new Error('Unlock your post-quantum keys first (Post-Quantum Keys page)');
  return unlocked;
}

/** Encrypt + sign a message for the given recipients. Returns armoured text to send as a normal email body. */
export async function encryptForSend(owner: string, to: string[], subject: string, body: string, attachments: Attachment[] = []) {
  const me = requireUnlocked(owner);
  const bundles: PublicBundle[] = [];
  const missing: string[] = [];
  for (const addr of to) {
    try { bundles.push((await fetchAndPin(owner, addr)).bundle); }
    catch (e: any) {
      if (e?.name === 'KeyChangedError') throw e;
      if (e?.response?.status === 404) missing.push(addr); else throw e;
    }
  }
  if (missing.length) throw new Error(`These recipients have not set up post-quantum keys yet: ${missing.join(', ')}`);
  return encryptMail({ subject, body, attachments }, { bundle: me.bundle, secret: me.secret }, bundles);
}

/** Verify and decrypt an armoured message. `transportFrom` is the From header the mail provider shows. */
export async function decryptReceived(owner: string, armored: string, transportFrom?: string): Promise<DecryptedMail> {
  const me = requireUnlocked(owner);
  const sender = peekSender(armored).email;
  const store = new LocalPinStorage(owner);
  if (!store.get(sender) && sender !== me.email) await fetchAndPin(owner, sender);
  return decryptMail(armored, { bundle: me.bundle, secret: me.secret }, {
    transportFrom,
    getSenderBundle: (e) => (e === me.email ? me.bundle : store.get(e)?.bundle),
  });
}

export const pinFor = (owner: string, email: string) => new LocalPinStorage(owner).get(normEmail(email));
