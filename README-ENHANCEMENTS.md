# QuMail: post-quantum end-to-end enhancements

**Original project:** QuMail by team **Data_Qubits** (team leader Ankit Singh, Guru Ghasidas Vishwavidyalaya, Bilaspur),
built for Smart India Hackathon 2025 problem **SIH25179, "Quantum-Secure Email Client" (ISRO)**, where it received the
Quantum Frontier Award. Upstream code: https://github.com/Harsh0369/QuMail (backend originally `Ankit08singh/SIH_BACKEND`).
All credit for the original app, UI, Gmail/Outlook integration and QKD-simulator work goes to the Data_Qubits team.

**Licence note:** the upstream repository has no LICENSE file. `package.json` says MIT (root) and ISC (backend), but
without a licence file the reuse terms are not clear. Ask the original authors before publishing this fork.

## What the original did (and what was wrong)

| Area | Original behaviour | Problem |
|---|---|---|
| "Post-Quantum" mode | Server makes a new Kyber + Dilithium key pair **per message** and writes the **Kyber private key** into the email metadata (`kskdpk`) | Anyone who sees the email can decrypt it; the throw-away Dilithium key proves nothing about the sender. It also crashed (`ReferenceError: kyber is not defined`) because the libraries were never imported. `kyber-crystals` / `dilithium-crystals` are pre-standard round-3 builds, not FIPS 203/204 |
| "AES Standard" mode | Key = PBKDF2(sorted sender + recipient address) | Anyone who knows both addresses can decrypt (demonstrated by `scripts/probe_original.js`) |
| QKD modes | Keys from a QuKayDee ETSI-014 simulator; on failure silently fall back to the email-derived key but still label the mail "QKD" | Silent downgrade, misleading label; the server sees all plaintext, so not end-to-end |
| OTP mode | XOR with a QKD key | If the key is shorter than the message, the tail is sent in the clear (`byte ^ undefined`) |
| Decrypt endpoint | Any signed-in user can ask the server to decrypt any message | Decryption oracle for other people's mail |
| Secrets | `src/newCerts.zip` committed with the KME client **private keys** | Leaked credentials (removed here; the upstream copy is still public, so those simulator keys should be treated as burned) |
| TLS to KME | `rejectUnauthorized: false` on key retrieval | MITM of key material possible |
| MIME | Subject/To not sanitised; bodies over 1 MB silently truncated | Header injection; truncated ciphertext |
| Tests | None | |

## What I added

### `packages/pqmail-core` (new, TypeScript, runs in browser and Node)
Built only on the audited `@noble/*` libraries:

- **Hybrid KEM: X-Wing** (ML-KEM-768 + X25519, `draft-connolly-cfrg-xwing-kem`), so mail stays safe if *either* lattice crypto or the classical curve breaks.
- **Signatures: ML-DSA-65** (FIPS 204) with a protocol context string, over a hash of the full header **and** ciphertext.
- **Content: AES-256-GCM**, keys separated with HKDF-SHA256; header hash used as AAD.
- **Long-term identity** (ML-DSA-65 + X-Wing) with self-signed public bundle and SHA-256 fingerprint / **safety number**.
- **Signed prekeys** (rotated every 3 days, valid 7) give **forward secrecy**: once a prekey's secret is deleted, mail sent to it can't be decrypted even if the device is later compromised.
- **Multi-recipient** with a sender self-copy; **subject, body and attachments are all encrypted**.
- **Receipt checks, in order:** suite pinned (no downgrade) → sender key must equal the *pinned* key → From header must match the signed sender → ML-DSA-65 signature → decrypt → inner/outer header consistency. Optional replay check.
- **TOFU key pinning** (`TofuDirectory`): a changed identity key raises `KeyChangedError` instead of being used.
- **Keys at rest**: sealed with scrypt (N=2^16, r=8) + AES-256-GCM.
- **ASCII armour** with SHA-256 checksum; survives CRLF and `> ` reply quoting.

### Backend (`SIH_BACKEND`)
- New **public-key directory**: `PUT /api/keys/me`, `GET /api/keys/:email`. Verifies signatures, only lets you publish your own address, and needs `replaceIdentity: true` to replace an identity key. Private keys never reach the server.
- `createApp()` factory so the API can be tested without MongoDB.
- Fixes: server-side PQC mode removed (returns a clear error), honest `AES-FALLBACK` / `confidential:false` labels, OTP short-key guard, decrypt endpoint restricted to the addressed recipient, cert paths from env (`.env.example`), TLS verification on, no logging of raw key material, MIME header-injection fix, armoured mail sent untruncated as `text/plain`.
- Removed bogus npm packages (`crypto`, `fs`, `https` placeholders) and the unused `kyber-crystals`, `dilithium-crystals`, `pqcrypto`, `argon2`.

### Frontend (`Qumail`)
- **"Post-Quantum E2E"** option in the compose security panel: encrypts and signs in the browser, then sends the armour as a normal email (Gmail or Outlook).
- Viewer detects armoured mail, verifies and decrypts in the browser, and shows sender safety number, verification state and whether a forward-secret prekey was used.
- New **`/pq-keys`** page: create / unlock / lock keys, look up and pin contacts, mark a contact verified after comparing safety numbers.
- Honest descriptions for the demo AES and QKD modes.

### Tooling
- Root scripts fixed (they pointed at non-existent `frontend/` and `backend/` folders), `npm test` runs everything, GitHub Actions workflow in `.github/workflows/test.yml`.

## Tests

```
npm --prefix packages/pqmail-core ci && npm --prefix packages/pqmail-core run build
npm --prefix packages/pqmail-core test   # 22 tests
npm --prefix SIH_BACKEND ci --ignore-scripts && npm --prefix SIH_BACKEND test   # 11 tests
npm --prefix Qumail ci --ignore-scripts && npm --prefix Qumail run build
```

Covered: algorithm sizes match FIPS 203/204 + X-Wing; bundle signature and key-swap detection; forged prekeys dropped;
multi-recipient round trip with Unicode and binary attachments; non-recipient, impersonation, From-spoofing, tampered
ciphertext/header/recipient list/signature, downgrade, transport corruption, replay; forward secrecy after prekey deletion;
expired-prekey fallback; passphrase sealing; TOFU key-change detection; key-directory API rules; the legacy fixes; and a
full publish → look up → encrypt → MIME transport → verify → decrypt flow.

**Not tested here:** live Gmail/Outlook OAuth sending, MongoDB, the Electron wrapper, the QKD simulator, and clicking
through the new UI in a real browser (it type-checks and builds, but needs a manual run with your own Google OAuth app).

## Known limits
- Keys live in one browser's `localStorage` (sealed). There is no multi-device sync or key backup yet.
- The directory is TOFU: the first key seen is trusted until users compare safety numbers.
- Metadata (who mails whom, sizes, timestamps) is visible to the mail provider, as with PGP/S-MIME.
- `@noble/post-quantum` is audited for earlier versions but, like all JS crypto, is not constant-time against local side channels.
