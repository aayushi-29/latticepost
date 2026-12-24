import { describe, it, expect } from 'vitest';
import {
  generateIdentity, rotatePrekey, pruneExpiredPrekeySecrets, forgetPrekey, verifyBundle, fingerprint, safetyNumber,
  encryptMail, decryptMail, peekSender, parseEnvelope, sealSecret, openSecret, TofuDirectory, armor, dearmor, looksArmored,
  SignatureError, SenderKeyMismatchError, NotARecipientError, PrekeyUnavailableError, DecryptionError, UnsupportedSuiteError,
  KeyChangedError, ReplayError, BadPassphraseError, FormatError, canonicalJson, fromB64, toB64, kem, dsa, SUITE,
  type PublicBundle,
} from '../src/index.js';

const T0 = Date.UTC(2026, 11, 24, 12, 0, 0);
const DAY = 24 * 3600e3;
const FAST_KDF = { N: 2 ** 10, r: 8, p: 1 };

function user(email: string, withPrekey = true) {
  let { bundle, secret } = generateIdentity(email, T0);
  if (withPrekey) ({ bundle, secret } = rotatePrekey(bundle, secret, 7 * DAY, T0));
  return { bundle, secret };
}
const dirOf = (...bs: PublicBundle[]) => (e: string) => bs.find((b) => b.email === e);
const tamperJson = (armored: string, f: (env: any) => void) => { const env = JSON.parse(dearmor(armored)); f(env); return armor(canonicalJson(env)); };

describe('primitives are the FIPS / IETF algorithms we claim', () => {
  it('uses ML-DSA-65 and X-Wing key sizes', () => {
    expect(dsa.lengths.publicKey).toBe(1952);       // FIPS 204 ML-DSA-65
    expect(dsa.lengths.signature).toBe(3309);
    expect(kem.lengths.publicKey).toBe(1216);       // X-Wing = 1184 (ML-KEM-768) + 32 (X25519)
    expect(kem.lengths.cipherText).toBe(1120);      // 1088 + 32
  });
  it('X-Wing round trip and wrong key gives a different secret', () => {
    const a = kem.keygen(), m = kem.keygen();
    const { cipherText, sharedSecret } = kem.encapsulate(a.publicKey);
    expect(toB64(kem.decapsulate(cipherText, a.secretKey))).toBe(toB64(sharedSecret));
    expect(toB64(kem.decapsulate(cipherText, m.secretKey))).not.toBe(toB64(sharedSecret));
  });
});

describe('identity bundles', () => {
  it('self-signature verifies and fingerprint is stable', () => {
    const a = user('Alice@Example.com');
    expect(a.bundle.email).toBe('alice@example.com');
    const v = verifyBundle(JSON.parse(JSON.stringify(a.bundle)));
    expect(fingerprint(v)).toBe(fingerprint(a.bundle));
    expect(safetyNumber(fingerprint(v))).toMatch(/^([0-9A-F]{4} ){9}[0-9A-F]{4}$/);
    expect(v.prekeys).toHaveLength(1);
  });
  it('rejects a bundle whose KEM key was swapped by a key server', () => {
    const a = user('alice@example.com'), evil = user('evil@example.com');
    expect(() => verifyBundle({ ...a.bundle, kemPk: evil.bundle.kemPk })).toThrow(SignatureError);
  });
  it('silently drops a prekey not signed by the identity key', () => {
    const a = user('alice@example.com'), evil = user('alice@example.com');
    const mixed = { ...a.bundle, prekeys: [...a.bundle.prekeys, evil.bundle.prekeys[0]] };
    expect(verifyBundle(mixed).prekeys.map((p) => p.id)).toEqual([a.bundle.prekeys[0].id]);
  });
  it('rejects other suites', () => {
    const a = user('alice@example.com');
    expect(() => verifyBundle({ ...a.bundle, suite: 'RSA-2048' })).toThrow(FormatError);
  });
});

describe('end-to-end mail', () => {
  const alice = user('alice@example.com'), bob = user('bob@example.com'), carol = user('carol@example.com', false), eve = user('eve@example.com');
  const get = dirOf(alice.bundle, bob.bundle, carol.bundle, eve.bundle);
  const mail = {
    subject: 'Launch window', body: 'T-0 moved to 04:10 IST. नमस्ते 🚀',
    attachments: [{ name: 'orbit.bin', type: 'application/octet-stream', data: Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 255) }],
  };

  it('round trips subject, unicode body and binary attachment to several recipients', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle, carol.bundle], { now: T0 });
    expect(looksArmored(armored)).toBe(true);
    expect(armored).not.toContain('Launch window');
    for (const r of [bob, carol, alice]) {
      const d = await decryptMail(armored, r, { getSenderBundle: get, transportFrom: 'Alice <alice@example.com>', now: T0 + 1000 });
      expect(d.subject).toBe(mail.subject);
      expect(d.body).toBe(mail.body);
      expect(toB64(d.attachments![0].data)).toBe(toB64(mail.attachments[0].data));
      expect(d.signatureVerified).toBe(true);
      expect(d.to).toEqual(['bob@example.com', 'carol@example.com']);
    }
  });

  it('uses the signed prekey when there is one (forward secret) and the identity key otherwise', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle, carol.bundle], { now: T0 });
    expect((await decryptMail(armored, bob, { getSenderBundle: get, now: T0 })).forwardSecret).toBe(true);
    expect((await decryptMail(armored, carol, { getSenderBundle: get, now: T0 })).keyUsed).toBe('identity');
  });

  it('a non-recipient cannot read it', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    await expect(decryptMail(armored, eve, { getSenderBundle: get, now: T0 })).rejects.toThrow(NotARecipientError);
  });

  it('copying a recipient entry onto another identity does not help', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    const forged = tamperJson(armored, (e) => { e.hdr.rcpts[0].email = 'eve@example.com'; e.hdr.rcpts[0].fp = fingerprint(eve.bundle); });
    await expect(decryptMail(forged, eve, { getSenderBundle: get, now: T0 })).rejects.toThrow(SignatureError);
  });

  it('detects tampering with ciphertext, header, recipients or signature', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    const cases = [
      (e: any) => { const c = fromB64(e.ct); c[10] ^= 1; e.ct = toB64(c); },
      (e: any) => { e.hdr.date += 1; },
      (e: any) => { e.hdr.to = ['bob@example.com', 'mallory@example.com']; },
      (e: any) => { const s = fromB64(e.sig); s[0] ^= 1; e.sig = toB64(s); },
      (e: any) => { e.hdr.rcpts[0].key = 'identity'; },
    ];
    for (const f of cases) {
      await expect(decryptMail(tamperJson(armored, f), bob, { getSenderBundle: get, now: T0 })).rejects.toThrow(SignatureError);
    }
  });

  it('rejects impersonation: Eve signs with her key but claims to be Alice', async () => {
    const forged = encryptMail(mail, { bundle: eve.bundle, secret: eve.secret }, [bob.bundle], { now: T0 });
    const relabeled = tamperJson(forged, (e) => { e.hdr.from = { email: 'alice@example.com', fp: fingerprint(eve.bundle) }; });
    await expect(decryptMail(relabeled, bob, { getSenderBundle: get, now: T0 })).rejects.toThrow(SenderKeyMismatchError);
    const relabeled2 = tamperJson(forged, (e) => { e.hdr.from = { email: 'alice@example.com', fp: fingerprint(alice.bundle) }; });
    await expect(decryptMail(relabeled2, bob, { getSenderBundle: get, now: T0 })).rejects.toThrow(SignatureError);
  });

  it('rejects a From header that does not match the signed sender', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    await expect(decryptMail(armored, bob, { getSenderBundle: get, transportFrom: 'ceo@example.com', now: T0 })).rejects.toThrow(SenderKeyMismatchError);
  });

  it('refuses unknown versions/suites instead of downgrading', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    await expect(decryptMail(tamperJson(armored, (e) => { e.suite = 'AES-256-GCM'; }), bob, { getSenderBundle: get })).rejects.toThrow(UnsupportedSuiteError);
  });

  it('detects transport corruption via the armour checksum', () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    const lines = armored.split('\n'); const i = lines.findIndex((l) => l.startsWith('Checksum')) + 3;
    lines[i] = lines[i].slice(0, 10) + (lines[i][10] === 'A' ? 'B' : 'A') + lines[i].slice(11);
    expect(() => parseEnvelope(lines.join('\n'))).toThrow(FormatError);
    // but survives CRLF and extra blank lines added by mail clients
    expect(peekSender(armored.replace(/\n/g, '\r\n')).email).toBe('alice@example.com');
    // and a copy quoted in a reply ("> " prefixes)
    expect(peekSender(armored.split('\n').map((l) => '> ' + l).join('\n')).email).toBe('alice@example.com');
  });

  it('blocks replays when the caller tracks message ids', async () => {
    const armored = encryptMail(mail, alice, [bob.bundle], { now: T0 });
    const seen = new Set<string>();
    const opts = { getSenderBundle: get, now: T0, seen: (id: string) => { const s = seen.has(id); seen.add(id); return s; } };
    await decryptMail(armored, bob, opts);
    await expect(decryptMail(armored, bob, opts)).rejects.toThrow(ReplayError);
  });

  it('wrong secret for the right identity fails to decrypt', async () => {
    const armored = encryptMail(mail, alice, [carol.bundle], { now: T0 });
    const broken = { bundle: carol.bundle, secret: { ...carol.secret, kemSk: eve.secret.kemSk } };
    await expect(decryptMail(armored, broken, { getSenderBundle: get, now: T0 })).rejects.toThrow(DecryptionError);
  });
});

describe('forward secrecy with signed prekeys', () => {
  it('old mail becomes unreadable once the prekey secret is deleted, new mail uses the new prekey', async () => {
    const alice = user('alice@example.com');
    let bob = user('bob@example.com');
    const oldMail = encryptMail({ subject: 's', body: 'old' }, alice, [bob.bundle], { now: T0 });
    const oldId = bob.bundle.prekeys[0].id;

    const r = rotatePrekey(bob.bundle, bob.secret, 7 * DAY, T0 + 8 * DAY); // old one expired and leaves the bundle
    bob = { bundle: r.bundle, secret: r.secret };
    expect(bob.bundle.prekeys.map((p) => p.id)).toEqual([r.prekeyId]);
    const get = dirOf(alice.bundle, bob.bundle);
    // still readable during the grace period
    expect((await decryptMail(oldMail, bob, { getSenderBundle: get, now: T0 + 8 * DAY })).body).toBe('old');
    const pruned = pruneExpiredPrekeySecrets(bob.bundle, bob.secret, 2 * DAY, T0 + 10 * DAY, { [oldId]: T0 + 7 * DAY });
    expect(Object.keys(pruned.prekeySecrets)).toEqual([r.prekeyId]);
    await expect(decryptMail(oldMail, { bundle: bob.bundle, secret: pruned }, { getSenderBundle: get, now: T0 + 10 * DAY })).rejects.toThrow(PrekeyUnavailableError);

    const newMail = encryptMail({ subject: 's', body: 'new' }, alice, [bob.bundle], { now: T0 + 10 * DAY });
    const d = await decryptMail(newMail, { bundle: bob.bundle, secret: pruned }, { getSenderBundle: get, now: T0 + 10 * DAY });
    expect(d.keyUsed).toBe('prekey:' + r.prekeyId);
    expect((await decryptMail(newMail, { bundle: bob.bundle, secret: forgetPrekey(pruned, r.prekeyId) }, { getSenderBundle: get, now: T0 + 10 * DAY }).catch((e) => e)))
      .toBeInstanceOf(PrekeyUnavailableError);
  });

  it('senders skip expired prekeys and fall back to the identity key', async () => {
    const alice = user('alice@example.com'), bob = user('bob@example.com');
    const armored = encryptMail({ subject: '', body: 'late' }, alice, [bob.bundle], { now: T0 + 30 * DAY });
    const d = await decryptMail(armored, bob, { getSenderBundle: dirOf(alice.bundle, bob.bundle), now: T0 + 30 * DAY });
    expect(d.keyUsed).toBe('identity');
  });
});

describe('key storage at rest', () => {
  it('seals with a passphrase and rejects a wrong one', () => {
    const a = user('alice@example.com');
    const file = sealSecret(a.secret, 'correct horse battery', FAST_KDF);
    expect(JSON.stringify(file)).not.toContain(a.secret.dsaSeed);
    expect(openSecret(JSON.parse(JSON.stringify(file)), 'correct horse battery')).toEqual(JSON.parse(canonicalJson(a.secret)));
    expect(() => openSecret(file, 'wrong horse battery')).toThrow(BadPassphraseError);
    expect(() => sealSecret(a.secret, 'short')).toThrow(FormatError);
    expect(() => openSecret({ ...file, kdf: { ...file.kdf, N: 2 ** 30 } }, 'x')).toThrow(FormatError);
  });
});

describe('trust on first use', () => {
  it('pins the first key, accepts same-identity prekey rotation, flags a changed identity', async () => {
    const dir = new TofuDirectory();
    const a = user('alice@example.com');
    const rec = await dir.pin(a.bundle, { now: T0 });
    expect(rec.verified).toBe(false);
    const rotated = rotatePrekey(a.bundle, a.secret, DAY, T0 + DAY).bundle;
    expect((await dir.pin(rotated)).bundle.prekeys.length).toBe(2);
    const impostor = user('alice@example.com');
    await expect(dir.pin(impostor.bundle)).rejects.toThrow(KeyChangedError);
    expect((await dir.get('alice@example.com'))!.fingerprint).toBe(fingerprint(a.bundle));
    await dir.markVerified('alice@example.com', fingerprint(a.bundle));
    expect((await dir.get('ALICE@example.com'))!.verified).toBe(true);
    const accepted = await dir.pin(impostor.bundle, { acceptChange: true });
    expect(accepted.fingerprint).toBe(fingerprint(impostor.bundle));
    expect(accepted.verified).toBe(false);
  });
});

describe('suite constant', () => {
  it('is pinned', () => expect(SUITE).toBe('QMPQ1-XWING768-MLDSA65-AES256GCM-HKDFSHA256'));
});
