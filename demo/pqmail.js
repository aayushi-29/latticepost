// ../enhanced/packages/pqmail-core/src/suite.ts
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";

// ../enhanced/packages/pqmail-core/src/encoding.ts
var utf8 = (s) => new TextEncoder().encode(s);
var fromUtf8 = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function toB64(b) {
  let s = "";
  const CHUNK = 32768;
  for (let i = 0; i < b.length; i += CHUNK) s += String.fromCharCode(...b.subarray(i, i + CHUNK));
  return btoa(s);
}
function fromB64(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new FormatError("invalid base64");
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toHex(b) {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
function canonicalJson(v) {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new FormatError("non-finite number in canonical JSON");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  if (typeof v === "object") {
    const o = v;
    return "{" + Object.keys(o).filter((k) => o[k] !== void 0).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k])).join(",") + "}";
  }
  throw new FormatError("unsupported value in canonical JSON");
}
var normEmail = (e) => {
  const m = String(e || "").trim().toLowerCase().match(/<([^>]+)>/);
  return (m ? m[1] : String(e || "").trim().toLowerCase()).trim();
};
var FormatError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "FormatError";
  }
};

// ../enhanced/packages/pqmail-core/src/suite.ts
var SUITE = "QMPQ1-XWING768-MLDSA65-AES256GCM-HKDFSHA256";
var VERSION = 1;
var SIG_CONTEXT = utf8("latticepost-pq-v1");
var kem = ml_kem768_x25519;
var dsa = ml_dsa65;
var kdf = (ikm, salt, info, len = 32) => hkdf(sha256, ikm, salt, typeof info === "string" ? utf8(info) : info, len);
function aeadSeal(key, plaintext, aad) {
  const iv = randomBytes(12);
  return { iv, ct: gcm(key, iv, aad).encrypt(plaintext) };
}
function aeadOpen(key, iv, ct, aad) {
  return gcm(key, iv, aad).decrypt(ct);
}
var signBytes = (msg, dsaSeed) => dsa.sign(msg, dsa.keygen(dsaSeed).secretKey, { context: SIG_CONTEXT });
var verifyBytes = (sig, msg, pk) => {
  try {
    return dsa.verify(sig, msg, pk, { context: SIG_CONTEXT });
  } catch {
    return false;
  }
};

// ../enhanced/packages/pqmail-core/src/errors.ts
var UnsupportedSuiteError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "UnsupportedSuiteError";
  }
};
var SignatureError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "SignatureError";
  }
};
var SenderKeyMismatchError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "SenderKeyMismatchError";
  }
};
var NotARecipientError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "NotARecipientError";
  }
};
var PrekeyUnavailableError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "PrekeyUnavailableError";
  }
};
var DecryptionError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "DecryptionError";
  }
};
var KeyChangedError = class extends Error {
  constructor(email, pinnedFingerprint, newFingerprint) {
    super(`Key for ${email} changed from ${pinnedFingerprint} to ${newFingerprint}; verify the safety number before trusting it`);
    this.email = email;
    this.pinnedFingerprint = pinnedFingerprint;
    this.newFingerprint = newFingerprint;
    this.name = "KeyChangedError";
  }
};
var ReplayError = class extends Error {
  constructor(m) {
    super(m);
    this.name = "ReplayError";
  }
};
var BadPassphraseError = class extends Error {
  constructor(m = "wrong passphrase or corrupted key file") {
    super(m);
    this.name = "BadPassphraseError";
  }
};

// ../enhanced/packages/pqmail-core/src/identity.ts
var identityStatement = (b) => utf8(canonicalJson({ t: "latticepost-identity", suite: b.suite, email: b.email, sigPk: b.sigPk, kemPk: b.kemPk, created: b.created }));
var prekeyStatement = (email, identityFp, p) => utf8(canonicalJson({ t: "latticepost-prekey", email, identityFp, id: p.id, kemPk: p.kemPk, created: p.created, expires: p.expires }));
function fingerprint(b) {
  return toHex(sha256(identityStatement(b)));
}
var safetyNumber = (fp) => fp.slice(0, 40).toUpperCase().match(/.{4}/g).join(" ");
function generateIdentity(email, now = Date.now()) {
  email = normEmail(email);
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new FormatError("invalid email address");
  const dsaSeed = randomBytes(32);
  const sigPk = toB64(dsa.keygen(dsaSeed).publicKey);
  const k = kem.keygen();
  const partial = { v: 1, suite: SUITE, email, sigPk, kemPk: toB64(k.publicKey), created: now };
  const selfSig = toB64(signBytes(identityStatement(partial), dsaSeed));
  return {
    bundle: { ...partial, selfSig, prekeys: [] },
    secret: { v: 1, email, dsaSeed: toB64(dsaSeed), kemSk: toB64(k.secretKey), prekeySecrets: {} }
  };
}
function rotatePrekey(bundle, secret, ttlMs = 7 * 24 * 36e5, now = Date.now()) {
  const k = kem.keygen();
  const id = toHex(randomBytes(8));
  const fp = fingerprint(bundle);
  const p = { id, kemPk: toB64(k.publicKey), created: now, expires: now + ttlMs };
  const sig = toB64(signBytes(prekeyStatement(bundle.email, fp, p), fromB64(secret.dsaSeed)));
  const prekeys = [...bundle.prekeys.filter((x) => x.expires > now), { ...p, sig }];
  return {
    bundle: { ...bundle, prekeys },
    secret: { ...secret, prekeySecrets: { ...secret.prekeySecrets, [id]: toB64(k.secretKey) } },
    prekeyId: id
  };
}
function pruneExpiredPrekeySecrets(bundle, secret, graceMs = 7 * 24 * 36e5, now = Date.now(), expiredIds) {
  const expiry = { ...expiredIds || {} };
  for (const p of bundle.prekeys) expiry[p.id] = p.expires;
  const keep = {};
  for (const [id, sk] of Object.entries(secret.prekeySecrets)) {
    const exp = expiry[id];
    if (exp !== void 0 && exp + graceMs > now) keep[id] = sk;
  }
  return { ...secret, prekeySecrets: keep };
}
function forgetPrekey(secret, id) {
  const { [id]: _gone, ...rest } = secret.prekeySecrets;
  return { ...secret, prekeySecrets: rest };
}
function verifyBundle(b) {
  const x = b;
  if (!x || x.v !== 1 || x.suite !== SUITE || typeof x.email !== "string" || typeof x.sigPk !== "string" || typeof x.kemPk !== "string" || typeof x.created !== "number" || typeof x.selfSig !== "string" || !Array.isArray(x.prekeys)) {
    throw new FormatError("malformed public key bundle");
  }
  if (x.email !== normEmail(x.email)) throw new FormatError("bundle email must be normalised");
  const sigPk = fromB64(x.sigPk);
  if (sigPk.length !== dsa.lengths.publicKey) throw new FormatError("bad ML-DSA public key length");
  if (fromB64(x.kemPk).length !== kem.lengths.publicKey) throw new FormatError("bad X-Wing public key length");
  if (!verifyBytes(fromB64(x.selfSig), identityStatement(x), sigPk)) throw new SignatureError("bundle self-signature is invalid");
  const fp = fingerprint(x);
  const prekeys = x.prekeys.filter((p) => p && typeof p.id === "string" && typeof p.kemPk === "string" && typeof p.sig === "string" && typeof p.created === "number" && typeof p.expires === "number" && fromB64(p.kemPk).length === kem.lengths.publicKey && verifyBytes(fromB64(p.sig), prekeyStatement(x.email, fp, p), sigPk));
  return { v: 1, suite: x.suite, email: x.email, sigPk: x.sigPk, kemPk: x.kemPk, created: x.created, selfSig: x.selfSig, prekeys };
}
function selectRecipientKey(b, now = Date.now()) {
  const live = b.prekeys.filter((p) => p.created <= now + 5 * 6e4 && p.expires > now).sort((a, c) => c.created - a.created);
  if (live.length) return { ref: "prekey:" + live[0].id, pk: fromB64(live[0].kemPk) };
  return { ref: "identity", pk: fromB64(b.kemPk) };
}
function publicFromSecret(secret) {
  return { sigPk: dsa.keygen(fromB64(secret.dsaSeed)).publicKey };
}
var _internal = { identityStatement, prekeyStatement };

// ../enhanced/packages/pqmail-core/src/keystore.ts
import { scrypt } from "@noble/hashes/scrypt.js";
var DEFAULT_KDF = { N: 2 ** 16, r: 8, p: 1 };
var AAD = utf8("latticepost-keyfile-v1");
function sealSecret(secret, passphrase, params = DEFAULT_KDF) {
  if (!passphrase || passphrase.length < 8) throw new FormatError("passphrase must be at least 8 characters");
  const salt = randomBytes(16);
  const key = scrypt(utf8(passphrase.normalize("NFKC")), salt, { ...params, dkLen: 32 });
  const { iv, ct } = aeadSeal(key, utf8(canonicalJson(secret)), AAD);
  key.fill(0);
  return { v: 1, kdf: { alg: "scrypt", ...params, salt: toB64(salt) }, iv: toB64(iv), ct: toB64(ct) };
}
function openSecret(file, passphrase) {
  if (!file || file.v !== 1 || file.kdf?.alg !== "scrypt") throw new FormatError("unknown key file format");
  const { N, r, p } = file.kdf;
  if (N > 2 ** 20 || r > 32 || p > 4) throw new FormatError("refusing oversized KDF parameters");
  const key = scrypt(utf8(passphrase.normalize("NFKC")), fromB64(file.kdf.salt), { N, r, p, dkLen: 32 });
  try {
    return JSON.parse(fromUtf8(aeadOpen(key, fromB64(file.iv), fromB64(file.ct), AAD)));
  } catch {
    throw new BadPassphraseError();
  } finally {
    key.fill(0);
  }
}

// ../enhanced/packages/pqmail-core/src/directory.ts
var MemoryPinStorage = class {
  m = /* @__PURE__ */ new Map();
  get(e) {
    return this.m.get(e);
  }
  set(e, r) {
    this.m.set(e, r);
  }
};
var TofuDirectory = class {
  constructor(store = new MemoryPinStorage()) {
    this.store = store;
  }
  async pin(untrusted, opts = {}) {
    const bundle = verifyBundle(untrusted);
    const email = normEmail(bundle.email);
    const fp = fingerprint(bundle);
    const prev = await this.store.get(email);
    if (prev && prev.fingerprint !== fp && !opts.acceptChange) throw new KeyChangedError(email, prev.fingerprint, fp);
    const rec = prev && prev.fingerprint === fp ? { ...prev, bundle } : { fingerprint: fp, bundle, firstSeen: opts.now ?? Date.now(), verified: false };
    await this.store.set(email, rec);
    return rec;
  }
  async get(email) {
    return this.store.get(normEmail(email));
  }
  /** Call after the user compared safety numbers out-of-band. */
  async markVerified(email, fp) {
    const rec = await this.store.get(normEmail(email));
    if (!rec || rec.fingerprint !== fp) throw new KeyChangedError(normEmail(email), rec?.fingerprint ?? "none", fp);
    await this.store.set(normEmail(email), { ...rec, verified: true });
  }
};

// ../enhanced/packages/pqmail-core/src/armor.ts
var ARMOR_BEGIN = "-----BEGIN LATTICEPOST PQ MESSAGE-----";
var ARMOR_END = "-----END LATTICEPOST PQ MESSAGE-----";
var MAX_ARMORED_BYTES = 40 * 1024 * 1024;
function armor(json, comment = "Encrypted with LatticePost post-quantum E2E. Open it in LatticePost to read.") {
  const raw = utf8(json);
  const b64 = toB64(raw).match(/.{1,64}/g) ?? [""];
  const sum = toHex(sha256(raw)).slice(0, 16);
  return [comment, "", ARMOR_BEGIN, `Checksum: ${sum}`, "", ...b64, ARMOR_END, ""].join("\n");
}
var looksArmored = (text) => !!text && text.includes(ARMOR_BEGIN) && text.includes(ARMOR_END);
function dearmor(text) {
  if (typeof text !== "string" || text.length > MAX_ARMORED_BYTES) throw new FormatError("message missing or too large");
  const s = text.replace(/\r\n?/g, "\n");
  const a = s.indexOf(ARMOR_BEGIN), b = s.indexOf(ARMOR_END);
  if (a < 0 || b < a) throw new FormatError("no LatticePost PQ armour found");
  const lines = s.slice(a + ARMOR_BEGIN.length, b).split("\n").map((l) => l.trim().replace(/^(>\s?)+/, "").trim());
  let sum = "";
  const body = [];
  for (const l of lines) {
    if (!l) continue;
    const m = l.match(/^Checksum:\s*([0-9a-f]{16})$/i);
    if (m) {
      sum = m[1].toLowerCase();
      continue;
    }
    body.push(l);
  }
  const raw = fromB64(body.join(""));
  if (!sum || toHex(sha256(raw)).slice(0, 16) !== sum) throw new FormatError("armour checksum mismatch (message was altered or truncated in transit)");
  return fromUtf8(raw);
}

// ../enhanced/packages/pqmail-core/src/message.ts
import { gcm as gcm2 } from "@noble/ciphers/aes.js";
var MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
var CLOCK_SKEW_MS = 10 * 6e4;
var wrapInfo = (msgId, r, kemCt) => concat(utf8(canonicalJson({ t: "latticepost-kek", suite: SUITE, msgId, email: r.email, fp: r.fp, key: r.key })), kemCt);
var wrapAad = (msgId, r) => utf8(canonicalJson({ t: "latticepost-wrap", msgId, email: r.email, fp: r.fp, key: r.key }));
var headerHash = (h) => sha256(utf8(canonicalJson(h)));
var sigInput = (h, ct) => concat(utf8("latticepost-msg-sig-v1|" + SUITE + "|"), headerHash(h), sha256(ct));
function encryptMail(mail, sender, recipients, opts = {}) {
  const now = opts.now ?? Date.now();
  if (!recipients.length) throw new FormatError("at least one recipient is required");
  const att = mail.attachments ?? [];
  const attBytes = att.reduce((n, a) => n + a.data.length, 0);
  if (attBytes > MAX_ATTACHMENT_BYTES) throw new FormatError("attachments exceed 20 MiB");
  const me = verifyBundle(sender.bundle);
  if (normEmail(me.email) !== normEmail(sender.secret.email)) throw new FormatError("sender bundle and secret do not match");
  const meFp = fingerprint(me);
  const msgId = toHex(randomBytes(16));
  const cek = randomBytes(32);
  const targets = recipients.map(verifyBundle);
  const to = [...new Set(targets.map((b) => normEmail(b.email)))];
  if (opts.includeSelf !== false && !targets.some((b) => fingerprint(b) === meFp)) targets.push(me);
  const rcpts = targets.map((b) => {
    const { ref, pk } = selectRecipientKey(b, now);
    const meta = { email: normEmail(b.email), fp: fingerprint(b), key: ref };
    const { cipherText, sharedSecret } = kem.encapsulate(pk);
    const kek = kdf(sharedSecret, utf8(msgId), wrapInfo(msgId, meta, cipherText));
    const { iv, ct: ct2 } = aeadSeal(kek, cek, wrapAad(msgId, meta));
    kek.fill(0);
    sharedSecret.fill(0);
    return { ...meta, kemCt: toB64(cipherText), iv: toB64(iv), wrapped: toB64(ct2) };
  });
  const bodyIvBytes = randomBytes(12);
  const hdr = { msgId, date: now, from: { email: me.email, fp: meFp }, to, rcpts, bodyIv: toB64(bodyIvBytes) };
  const inner = canonicalJson({
    msgId,
    from: me.email,
    to,
    date: now,
    subject: String(mail.subject ?? ""),
    body: String(mail.body ?? ""),
    attachments: att.map((a) => ({ name: String(a.name), type: String(a.type || "application/octet-stream"), data: toB64(a.data) }))
  });
  const bodyKey = kdf(cek, utf8(msgId), "latticepost-body-key");
  const ct = gcm2(bodyKey, bodyIvBytes, headerHash(hdr)).encrypt(utf8(inner));
  bodyKey.fill(0);
  cek.fill(0);
  const sig = signBytes(sigInput(hdr, ct), fromB64(sender.secret.dsaSeed));
  const env = { v: VERSION, suite: SUITE, hdr, ct: toB64(ct), sig: toB64(sig) };
  return armor(canonicalJson(env));
}
function parseEnvelope(armored) {
  let env;
  try {
    env = JSON.parse(dearmor(armored));
  } catch (e) {
    throw e instanceof FormatError ? e : new FormatError("envelope is not valid JSON");
  }
  if (!env || typeof env !== "object") throw new FormatError("bad envelope");
  if (env.v !== VERSION || env.suite !== SUITE) throw new UnsupportedSuiteError(`unsupported version/suite ${env.v}/${env.suite}; refusing to downgrade`);
  const h = env.hdr;
  if (!h || typeof h.msgId !== "string" || !/^[0-9a-f]{32}$/.test(h.msgId) || typeof h.date !== "number" || !h.from || typeof h.from.email !== "string" || typeof h.from.fp !== "string" || !Array.isArray(h.rcpts) || !Array.isArray(h.to) || typeof h.bodyIv !== "string" || typeof env.ct !== "string" || typeof env.sig !== "string") throw new FormatError("bad header");
  return env;
}
var peekSender = (armored) => {
  const e = parseEnvelope(armored);
  return { email: e.hdr.from.email, fingerprint: e.hdr.from.fp, msgId: e.hdr.msgId };
};
async function decryptMail(armored, me, opts) {
  const env = parseEnvelope(armored);
  const h = env.hdr;
  const now = opts.now ?? Date.now();
  const pinned = await opts.getSenderBundle(normEmail(h.from.email));
  if (!pinned) throw new SenderKeyMismatchError(`no trusted key on file for ${h.from.email}`);
  const sb = verifyBundle(pinned);
  if (normEmail(sb.email) !== normEmail(h.from.email) || fingerprint(sb) !== h.from.fp) {
    throw new SenderKeyMismatchError(`message claims key ${h.from.fp.slice(0, 16)}\u2026 for ${h.from.email}, which is not the pinned key`);
  }
  if (opts.transportFrom && normEmail(opts.transportFrom) !== normEmail(h.from.email)) {
    throw new SenderKeyMismatchError(`mail From (${normEmail(opts.transportFrom)}) does not match the signed sender (${h.from.email})`);
  }
  const ct = fromB64(env.ct);
  if (!verifyBytes(fromB64(env.sig), sigInput(h, ct), fromB64(sb.sigPk))) throw new SignatureError("ML-DSA-65 signature check failed: message was forged or tampered with");
  if (h.date > now + CLOCK_SKEW_MS) throw new FormatError("message is dated in the future");
  if (opts.seen && await opts.seen(h.msgId)) throw new ReplayError("this message was already processed (possible replay)");
  const myFp = fingerprint(verifyBundle(me.bundle));
  const entry = h.rcpts.find((r) => r.fp === myFp && normEmail(r.email) === normEmail(me.secret.email));
  if (!entry) throw new NotARecipientError("this message was not encrypted to your key");
  let sk;
  if (entry.key === "identity") sk = fromB64(me.secret.kemSk);
  else if (entry.key.startsWith("prekey:")) {
    const s = me.secret.prekeySecrets[entry.key.slice(7)];
    if (!s) throw new PrekeyUnavailableError("the prekey this message used has been deleted (forward secrecy) or never existed on this device");
    sk = fromB64(s);
  } else throw new FormatError("unknown key reference");
  let inner;
  try {
    const kemCt = fromB64(entry.kemCt);
    const ss = kem.decapsulate(kemCt, sk);
    const kek = kdf(ss, utf8(h.msgId), wrapInfo(h.msgId, entry, kemCt));
    const cek = aeadOpen(kek, fromB64(entry.iv), fromB64(entry.wrapped), wrapAad(h.msgId, entry));
    const bodyKey = kdf(cek, utf8(h.msgId), "latticepost-body-key");
    inner = JSON.parse(fromUtf8(aeadOpen(bodyKey, fromB64(h.bodyIv), ct, headerHash(h))));
    ss.fill(0);
    kek.fill(0);
    cek.fill(0);
    bodyKey.fill(0);
  } catch {
    throw new DecryptionError("could not decrypt (wrong key or corrupted message)");
  }
  if (inner.msgId !== h.msgId || normEmail(inner.from) !== normEmail(h.from.email) || inner.date !== h.date || canonicalJson(inner.to) !== canonicalJson(h.to)) throw new FormatError("inner and outer headers disagree");
  return {
    msgId: h.msgId,
    from: h.from.email,
    to: h.to,
    date: h.date,
    subject: inner.subject,
    body: inner.body,
    attachments: (inner.attachments || []).map((a) => ({ name: a.name, type: a.type, data: fromB64(a.data) })),
    senderFingerprint: h.from.fp,
    signatureVerified: true,
    keyUsed: entry.key,
    forwardSecret: entry.key !== "identity"
  };
}
export {
  ARMOR_BEGIN,
  ARMOR_END,
  BadPassphraseError,
  DEFAULT_KDF,
  DecryptionError,
  FormatError,
  KeyChangedError,
  MAX_ARMORED_BYTES,
  MAX_ATTACHMENT_BYTES,
  MemoryPinStorage,
  NotARecipientError,
  PrekeyUnavailableError,
  ReplayError,
  SIG_CONTEXT,
  SUITE,
  SenderKeyMismatchError,
  SignatureError,
  TofuDirectory,
  UnsupportedSuiteError,
  VERSION,
  _internal,
  aeadOpen,
  aeadSeal,
  armor,
  canonicalJson,
  dearmor,
  decryptMail,
  dsa,
  encryptMail,
  fingerprint,
  forgetPrekey,
  fromB64,
  generateIdentity,
  kdf,
  kem,
  looksArmored,
  normEmail,
  openSecret,
  parseEnvelope,
  peekSender,
  pruneExpiredPrekeySecrets,
  publicFromSecret,
  randomBytes,
  rotatePrekey,
  safetyNumber,
  sealSecret,
  selectRecipientKey,
  sha256,
  signBytes,
  toB64,
  toHex,
  verifyBundle,
  verifyBytes
};
