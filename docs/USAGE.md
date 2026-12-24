# LatticePost: usage guide and project overview

Last updated Dec 24, 2026. The live version of this guide is a Claude Doc.

## What LatticePost is and why it exists

LatticePost is an email client that encrypts and signs mail end to end with post-quantum cryptography, so a message recorded today stays unreadable even after large quantum computers arrive. It is an enhanced fork of QuMail, built by team Data\_Qubits (team leader Ankit Singh, Guru Ghasidas Vishwavidyalaya, Bilaspur) for Smart India Hackathon 2025, problem SIH25179 “Quantum-Secure Email Client” set by ISRO, where it received the Quantum Frontier Award.

**The threat it answers: harvest now, decrypt later.** Today’s email encryption (RSA and elliptic-curve keys in PGP, S/MIME and TLS) can be broken by a large enough quantum computer running Shor’s algorithm. Such a machine does not exist yet, but an attacker can record encrypted traffic now and decrypt it later. Anything that must stay secret for 10 or more years, such as mission plans, defence data or research, is already at risk.

**The answer: NIST’s post-quantum standards.** LatticePost uses ML-KEM (FIPS 203) to agree on keys and ML-DSA (FIPS 204) to sign, both built on lattice problems that are believed to resist quantum attacks. That lattice maths gives the project its name.

**What the original did and what changed.** The original QuMail had a polished Gmail/Outlook interface and quantum key distribution (QKD) simulator modes, but its “post-quantum” mode put the decryption key inside the email and crashed before sending, and its AES mode derived the key from the two email addresses. LatticePost keeps the original interface and credits the authors, and adds real end-to-end post-quantum encryption done in the browser, so the server never sees a message. The upstream repository has no licence file, so reuse terms are not yet settled with the original team.

## Who would use it and why

LatticePost suits people whose mail must stay confidential for years, and who cannot trust the mail server or the network in between.

| User | What they protect | Why LatticePost fits |
| --- | --- | --- |
| Space and government agencies (ISRO, the problem setter) | Mission plans, telemetry keys, launch schedules | Secrets outlive the move to quantum computers; mail stays on existing Gmail or Outlook accounts |
| Defence and strategic research | Designs, procurement, field reports | Hybrid encryption stays safe if either the classical or the post-quantum half is broken |
| Research labs and universities | Unpublished results, patent drafts | Signatures prove who sent a file and that it was not altered |
| Legal, health and finance teams | Client files, records, deal documents | Forward secrecy limits damage if a laptop is stolen later |
| Students and engineers | A working reference for post-quantum email | Readable code with tests for every security claim |

It layers on top of ordinary email: the mail provider still delivers the message, but sees only an encrypted block plus the sender and recipient addresses.

## What it does

Every post-quantum message uses one fixed cipher suite, `QMPQ1-XWING768-MLDSA65-AES256GCM-HKDFSHA256`, named inside the signed header so a reader refuses anything weaker.

| Feature | How it works | Protects against |
| --- | --- | --- |
| Hybrid key exchange | X-Wing: ML-KEM-768 plus X25519, 1,216-byte public key | Quantum attacks, and a future flaw in either algorithm alone |
| Sender signatures | ML-DSA-65 (FIPS 204) over the full header and ciphertext | Forged senders, edited messages, swapped recipient lists |
| Content encryption | AES-256-GCM, keys separated with HKDF-SHA256 | Reading or silently altering subject, body or attachments |
| Forward secrecy | Signed prekeys: rotated after 3 days, valid 7, secrets deleted 14 days after expiry | Old mail being read after a later key theft |
| Key pinning | Trust on first use, plus a 40-digit safety number to compare in person | A key server that swaps in a fake key |
| Keys at rest | Private keys sealed in the browser with scrypt (N = 2^16, r = 8) and AES-256-GCM | A stolen laptop or browser profile without the passphrase |
| Many recipients | One random content key, wrapped separately for each recipient and a sender copy | Leaking which key opens which copy |
| Attachments | Encrypted inside the same message, up to 20 MiB | File contents and names reaching the provider |
| Safe transport | ASCII armour with a SHA-256 checksum, survives line endings and “> “ reply quoting | Truncation or corruption in transit |

The original QKD and AES modes still exist for comparison, but they are labelled honestly: the server sees their plaintext, and the AES key is derived from the two addresses, so they are demo modes only.

## How it works

Only the two browsers ever see the message text. The starred boxes hold the plaintext and the private keys.

```
 +-------------------------------------------+
 | * Sender's browser                        |   fetch public keys
 |   Encrypts with X-Wing, signs ML-DSA-65   |---------------------+
 |   Private keys sealed in local storage    |                     |
 +-------------------------------------------+                     |
                      | armoured message                           |
 + - - - - - - - - - -|- - Express backend - - - - - - - - - - - - |- - +
 |                    v                                            v    |
 |  +------------------------------------+   +-----------------------+  |
 |  | Mail relay                         |   | Key directory         |  |
 |  | Passes the armoured text unchanged |   | Public key bundles    |  |
 |  | Gmail API or SMTP                  |   | only, in MongoDB      |  |
 |  +------------------------------------+   +-----------------------+  |
 + - - - - - - - - - -|- - - - - - - - - - - - - - - - - - - - - - |- - +
                      | sent as plain-text mail                    |
                      v                                            |
 +-------------------------------------------+                     |
 | Mail provider                             |                     |
 | Sees the armour, addresses and timing     |                     |
 | Cannot read the message text              |                     |
 +-------------------------------------------+                     |
                      | recipient opens it                         |
                      v                                            |
 +-------------------------------------------+    sender's keys    |
 | * Recipient's browser                     |<--------------------+
 |   Checks the signature, then decrypts     |
 |   Private keys sealed in local storage    |
 +-------------------------------------------+
```

When you send a protected message, your browser asks the key directory for the recipient’s public keys, encrypts and signs the message, and wraps the result in ASCII armour. The backend and the mail provider only pass that armour along. The recipient’s browser checks the signature against the sender’s public keys and decrypts with private keys that never leave it.

**Where the code lives**

- `packages/pqmail-core`: the crypto library (X-Wing key exchange, ML-DSA-65 signatures, AES-256-GCM, signed prekeys, safety numbers, armour).
- `Qumail`: the Next.js web app, including the PQ keys page and the encrypt and decrypt steps.
- `SIH_BACKEND`: the Express server with sign-in, the key directory and the Gmail or SMTP mail relay.
- `electron`: the desktop app, which starts both servers and opens the web app in a locked-down window.
- `demo`: the browser-only demo that runs on Vercel.

## Live demo walkthrough

The demo at [latticepost-demo.vercel.app](https://latticepost-demo.vercel.app) runs the whole post-quantum flow in your browser with three simulated people; nothing is emailed and there is no server. It opens only after you sign in to Vercel as aayushi-29.

1. **Create keys** for Alice, Bob and Eve. Each card shows a safety number and one signed prekey; only the public half goes to the in-page directory.
2. **Send as Alice.** Keep Bob ticked, edit the subject and message, optionally attach a file, then press **Encrypt, sign and send**.
3. **Read the wire.** The middle box shows what a mail server would see: an armoured block with no readable subject, text or file name.
4. **Open as Bob.** Bob sees “Signature verified (ML-DSA-65)”, Alice’s safety number, “forward-secret prekey” and the original subject, text and attachment.
5. **Open as Eve.** Eve gets NotARecipientError: the message was never encrypted to her key.
6. **Tamper.** Press **Flip one ciphertext byte**, then open as Bob: SignatureError.
7. **Forge.** Press **Forge as Eve, claiming to be Alice**, then open as Bob: SenderKeyMismatchError, because Bob pinned Alice’s real key.
8. **Forward secrecy.** Send again, press **Delete current prekey** on Bob’s card, then open: PrekeyUnavailableError. Press **Rotate prekey** and send once more to see it work again.

## Running the full app locally

The full app needs Node.js 22, a MongoDB server (a free MongoDB Atlas cluster works) and, for real mail, your own Google OAuth client. The repository has three parts: `Qumail/` (Next.js web client), `SIH_BACKEND/` (Express API) and `packages/pqmail-core/` (the crypto library), plus `electron/` for the desktop app.

1. **Install everything** from the repository root:

```
npm run setup
```

2. **Configure the server.** Copy `SIH_BACKEND/.env.example` to `SIH_BACKEND/.env` and fill in your own values.
3. **Configure the web client.** Create `Qumail/.env.local` with the variables in the table below.
4. **Start web and server** together; the app opens at http://localhost:3000:

```
npm run start:dev-separate
```

5. **Desktop app (optional).** Run `npm install` once at the root, then `npm run start` to open the same app in an Electron window.

| Variable | Where | What it is |
| --- | --- | --- |
| `MONGO_URL` | server | MongoDB address, without a database name (the app uses `QuMail`) |
| `NEXTAUTH_SECRET` | server and web | The same long random string in both; the server uses it to read sign-in sessions |
| `NEXTAUTH_URL` | server and web | `http://localhost:3000` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | server and web | Your Google OAuth client; redirect URI `http://localhost:3000/api/auth/callback/google` |
| `AZURE_AD_CLIENT_ID`, `AZURE_AD_CLIENT_SECRET`, `AZURE_AD_TENANT_ID` | web | Only for Outlook sign-in |
| `NEXT_PUBLIC_BACKEND` | web | `http://localhost:8000/api` |
| `JWT_SECRET` | server | Signs tokens for the email-and-password login routes |
| `PORT`, `CORS_ORIGINS` | server | Default `8000`; the web client’s address |
| `MAIL_TRANSPORT`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | server | `gmail` (default) or `smtp` |
| `QKD_CERT_DIR`, `QKD_KME_ENC_HOST`, `QKD_KME_DEC_HOST`, `QKD_CA_FILE` | server | Only for the QKD simulator modes |

**Test mail mode.** Set `MAIL_TRANSPORT=smtp` with `SMTP_HOST=127.0.0.1` and `SMTP_PORT=1025` and run a local test mail server such as Mailpit, and outgoing mail lands there instead of in Gmail. Never commit `.env` files or the QKD certificate keys; `.gitignore` already excludes them.

## Using the app

Both people need LatticePost keys before they can exchange post-quantum mail; after that, sending and reading take one extra click each.

**Set up your keys (once per browser)**

1. Sign in with Google, then open `/pq-keys` (also linked as “Manage your PQ keys” in the compose panel).
2. Enter a passphrase of at least 8 characters twice and press **Create keys**. Your private keys are created and sealed in this browser; only the public bundle goes to the server.
3. Note your safety number. There is no recovery: if you forget the passphrase you must create new keys, and contacts will see a key-change warning.

**Verify a contact**

1. On `/pq-keys`, type their address under Contacts and press **Look up**. Their key is pinned on first use.
2. Compare the 40-digit safety number with them in person or on a call, then press **Mark verified**.
3. If their key ever changes, LatticePost refuses to use it and raises a key-change error instead of trusting it silently.

**Send**

1. Compose as usual and pick **Post-Quantum E2E** in the security panel.
2. Press **Send**. Subject, body and attachments are encrypted and signed in the browser; the email goes out with the subject “QuMail encrypted message”.
3. If a recipient has no published keys, sending stops and names them.

**Read**

1. Open the message and press the lock (**Decrypt message**) button.
2. If your keys are locked (they lock on every page reload), type your passphrase in the box that appears.
3. A green banner shows the verified sender, their safety number, whether you have verified them in person, and whether a forward-secret prekey was used. Any tampering or forgery shows an error instead of the text.

## Testing

37 automated tests and 21 end-to-end checks pass, covering every security claim in this guide.

| Suite | Checks | What it proves |
| --- | --- | --- |
| Crypto library (`packages/pqmail-core`) | 22 tests | Correct FIPS 203/204 and X-Wing key sizes; round trips with many recipients, Unicode and binary attachments; rejection of non-recipients, impersonation, spoofed From headers, tampering, downgrades, replays and corrupted armour; forward secrecy; passphrase sealing; key-change detection |
| Server (`SIH_BACKEND`) | 15 tests (13 without a database) | Key directory rules, fixes to the original modes, decoding real NextAuth tokens, full publish-to-decrypt flow, and key storage plus sign-up and login on a real MongoDB-compatible database |
| Browser (`e2e/run.mjs`) | 15 checks | Three users in Chromium against the real web app, server, database and a local SMTP server; the mail server never sees subject or text |
| Desktop (`e2e/electron-check.mjs`) | 6 checks | The Electron app starts its own servers, loads, blocks other sites and pop-ups, and gives the page no Node.js access |

Run the unit tests from the repository root:

```
npm test
```

Add `MONGO_TEST_URL=mongodb://127.0.0.1:27017` to include the database tests; `e2e/README.md` explains the browser and desktop checks. A GitHub Actions workflow in `.github/workflows/test.yml` runs all of them on every push.

## Known limits and what is untested

LatticePost is a strong prototype, not an audited product; these are the gaps to know before relying on it.

**Design limits**

- Keys live in one browser’s local storage. There is no multi-device sync and no backup, and keys lock on every page reload.
- Trust starts on first use: the first key seen for a contact is trusted until you compare safety numbers.
- The mail provider still sees who mailed whom, when, and roughly how large the message was, as with PGP or S/MIME.
- The crypto runs in JavaScript (`@noble` libraries). They are widely reviewed, but JavaScript code is not guaranteed constant-time against side channels on the same machine.
- The QKD and AES modes from the original are demos: the server sees their plaintext, and they talk to a QKD simulator, not real quantum hardware.

**Not yet tested**

- Signing in and sending through real Gmail or Outlook accounts, which needs your own Google or Microsoft app keys.
- A real MongoDB server: the database tests ran on FerretDB, a MongoDB-compatible stand-in.
- The QKD simulator account, and building the Windows installer with electron-builder.

**Licence**\
The original repository has no licence file, so keep LatticePost private until the Data\_Qubits team agrees to terms.

## Interview talking points

Short answers you can give when someone asks about this project.

- **Why it matters:** an attacker can record encrypted mail today and decrypt it once quantum computers can break RSA and elliptic curves. This is called harvest now, decrypt later, and it is why ISRO asked for a quantum-secure email client in SIH25179.
- **Why a hybrid key exchange:** X-Wing combines ML-KEM-768, the NIST post-quantum standard, with classic X25519. A message stays safe if either one holds, so a flaw found in the newer scheme does not expose mail on its own.
- **Why sign as well as encrypt:** ML-DSA-65 signatures prove who sent a message and that nobody changed it on the way.
- **What I found in the original:** the server-side PQC mode could not run (a missing import) and exposed the private key; the server could decrypt any message for any caller; the Google refresh token reached the browser; a helper only pretended to encrypt; and private certificate keys were committed to the repository.
- **What I changed:** encryption and decryption moved into the browser, so the server stores only public keys and never sees plaintext. Signed prekeys give forward secrecy, and safety numbers let two people check each other’s keys.
- **How I tested it:** 22 unit tests for the crypto library, 15 backend tests against a MongoDB-compatible database (FerretDB), a two-user browser run with Playwright and a local mail capture server (15 checks), and a desktop app check under Electron (6 checks).
- **Trade-offs:** trust on first use is simpler than certificates but needs users to compare safety numbers; keys in one browser are easy to set up but have no backup or sync; and the mail provider still sees who wrote to whom.
- **Credit:** the original client was built by team Data\_Qubits for SIH 2025. LatticePost is my extension of their work, not a replacement.
