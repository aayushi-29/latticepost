// Demonstrates two flaws in the ORIGINAL code (run against a tsc build of the upstream backend):
//   node scripts/probe_original.js <path-to-compiled-original-backend>
// Probe the original Data_Qubits encryption code (no network, no Gmail).
const path = process.argv[2];
const m = require(path + '/controllers/messageEncryption.js');
const crypto = require('crypto');
(async () => {
  const sender = 'alice@example.com', rcpt = 'bob@example.com';
  const r = await m.encryptMessage('Launch window moved to 04:10 IST', sender, rcpt, 'AES');
  const meta = JSON.parse(r.metadata);
  console.log('AES mode metadata.algorithm =', meta.algorithm, '| keyDerivation =', meta.keyDerivation);
  // Attacker who only knows both addresses re-derives the key:
  const combined = [sender, rcpt].sort().join(':');
  const salt = crypto.createHash('sha256').update(combined).digest();
  const key = crypto.pbkdf2Sync(combined, salt, 100000, 32, 'sha256');
  const p = Buffer.from(r.encryptedPayload, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(meta.iv, 'base64'));
  d.setAuthTag(p.subarray(-16));
  console.log('Attacker recovered plaintext:', Buffer.concat([d.update(p.subarray(0, -16)), d.final()]).toString());
  try { await m.encryptMessage('x', sender, rcpt, 'PQC'); console.log('PQC ok'); }
  catch (e) { console.log('PQC mode result:', e.constructor.name + ': ' + e.message); }
})();
