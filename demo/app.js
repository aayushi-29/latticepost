import {
  generateIdentity, rotatePrekey, forgetPrekey, encryptMail, decryptMail, fingerprint, safetyNumber,
  TofuDirectory, dearmor, armor, canonicalJson, fromB64, toB64,
} from './pqmail.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const users = {
  alice: { email: 'alice@isro.example', title: 'Alice (sender)' },
  bob: { email: 'bob@isro.example', title: 'Bob (recipient)' },
  eve: { email: 'eve@isro.example', title: 'Eve (not a recipient)' },
};
for (const u of Object.values(users)) u.dir = new TofuDirectory();
const directory = new Map(); // stands in for the backend key directory: public bundles only

function render(id) {
  const u = users[id], el = $('#' + id);
  const has = !!u.secret;
  el.innerHTML = `<h2>${u.title}</h2><div class="small">${u.email}</div>
    <div class="row"><button data-a="keys">${has ? 'Rotate prekey' : 'Create keys'}</button>
    ${id === 'bob' && has ? '<button class="ghost" data-a="burn">Delete current prekey (forward secrecy)</button>' : ''}</div>
    ${has ? `<div class="small">Safety number <code>${safetyNumber(fingerprint(u.bundle))}</code><br>${u.bundle.prekeys.length} signed prekey(s) published</div>` : ''}
    ${id === 'alice' ? `<label>To</label><div class="row"><label><input type="checkbox" id="toBob" checked style="width:auto"> Bob</label></div>
      <label>Subject</label><input id="subj" value="Launch window update">
      <label>Message</label><textarea id="body" rows="4">T-0 moved to 04:10 IST. Telemetry keys rotate at 22:00 UTC.</textarea>
      <label>Attachment (optional)</label><input type="file" id="file">
      <button data-a="send" ${has ? '' : 'disabled'}>Encrypt, sign and send</button>`
      : `<button data-a="open" ${has ? '' : 'disabled'}>Open the mail on the wire</button>`}
    <div class="out" id="${id}-out" hidden></div>`;
}
function show(id, ok, text) { const o = $(`#${id}-out`); o.hidden = false; o.className = 'out ' + (ok ? 'ok' : 'bad'); o.textContent = text; }

function publish(u) { directory.set(u.email, JSON.parse(JSON.stringify(u.bundle))); }

async function onAction(id, a) {
  const u = users[id];
  try {
    if (a === 'keys') {
      if (!u.secret) ({ bundle: u.bundle, secret: u.secret } = generateIdentity(u.email));
      ({ bundle: u.bundle, secret: u.secret } = rotatePrekey(u.bundle, u.secret));
      publish(u); render(id);
      show(id, true, 'Keys created in this browser. Only the public half was published to the directory.');
    } else if (a === 'burn') {
      const pid = u.bundle.prekeys.at(-1).id;
      u.secret = forgetPrekey(u.secret, pid); render(id);
      show(id, true, `Prekey ${pid} deleted. Mail already sent to it can no longer be decrypted, even by Bob.`);
    } else if (a === 'send') {
      const to = [];
      if ($('#toBob').checked) to.push(users.bob.email);
      if (!to.length) throw new Error('Pick a recipient');
      const bundles = [];
      for (const e of to) {
        const b = directory.get(e);
        if (!b) throw new Error(`${e} has not created keys yet`);
        bundles.push((await u.dir.pin(b)).bundle);   // TOFU pin
      }
      const f = $('#file').files[0];
      const attachments = f ? [{ name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) }] : [];
      const t = performance.now();
      const wire = encryptMail({ subject: $('#subj').value, body: $('#body').value, attachments }, u, bundles);
      $('#wire').value = wire;
      $('#wireinfo').textContent = `${wire.length.toLocaleString()} characters, encrypted and signed in ${Math.round(performance.now() - t)} ms.`;
      show(id, true, `Sent to ${to.join(', ')} (plus a copy for Alice's Sent folder).`);
    } else if (a === 'open') {
      const wire = $('#wire').value;
      if (!wire.trim()) throw new Error('Nothing on the wire yet');
      const d = await decryptMail(wire, u, {
        getSenderBundle: async (e) => {
          const pinned = await u.dir.get(e);
          if (pinned) return pinned.bundle;
          const b = directory.get(e); return b ? (await u.dir.pin(b)).bundle : undefined;
        },
      });
      const att = (d.attachments || []).map((x) => `${x.name} (${x.data.length} bytes)`).join(', ');
      show(id, true, `Signature verified (ML-DSA-65) from ${d.from}\nSender safety number ${safetyNumber(d.senderFingerprint)}\n` +
        `${d.forwardSecret ? 'Encrypted to a forward-secret prekey' : 'Encrypted to the long-term key'}\n\nSubject: ${d.subject}\n\n${d.body}${att ? `\n\nAttachment: ${att}` : ''}`);
    }
  } catch (e) {
    show(id, false, `${e.name || 'Error'}: ${e.message}`);
  }
}

document.addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-a]'); if (!b) return;
  onAction(b.closest('section').id, b.dataset.a);
});
$('#tamper').onclick = () => {
  try {
    const env = JSON.parse(dearmor($('#wire').value));
    const c = fromB64(env.ct); c[Math.floor(c.length / 2)] ^= 1; env.ct = toB64(c);
    $('#wire').value = armor(canonicalJson(env));
    $('#wireinfo').textContent = 'One byte of the ciphertext was flipped. Now try opening it as Bob.';
  } catch (e) { $('#wireinfo').textContent = 'Send a message first.'; }
};
$('#forge').onclick = () => {
  const eve = users.eve, bob = users.bob;
  if (!eve.secret || !bob.secret) { $('#wireinfo').textContent = 'Create keys for Eve and Bob first.'; return; }
  const forged = encryptMail({ subject: 'Urgent: send me the keys', body: 'This is Alice, honest.' }, eve, [directory.get(bob.email)]);
  const env = JSON.parse(dearmor(forged));
  env.hdr.from = { email: users.alice.email, fp: env.hdr.from.fp };
  $('#wire').value = armor(canonicalJson(env));
  $('#wireinfo').textContent = 'Eve signed this with her own key but labelled it as coming from Alice. Open it as Bob.';
};
for (const id of Object.keys(users)) render(id);
