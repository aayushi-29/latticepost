// End-to-end browser test of LatticePost's post-quantum mode between two users.
// Needs: built pqmail-core, built SIH_BACKEND (dist), built Qumail (.next, built with
// NEXT_PUBLIC_BACKEND=http://localhost:8000/api) and a MongoDB-compatible server at MONGO_URL.
// No real mail account or Google sign-in is used: sessions are minted locally with the test
// NEXTAUTH_SECRET and mail goes through the local SMTP hub in mailhub.mjs.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { encode } from 'next-auth/jwt';
import { startMailhub } from './mailhub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const SECRET = 'e2e-only-nextauth-secret-not-for-production';
const MONGO_URL = process.env.MONGO_URL || 'mongodb://127.0.0.1:27017';
const APP = 'http://localhost:3000';
const RUN = Date.now().toString(36);
const ALICE = `alice.${RUN}@latticepost.test`, BOB = `bob.${RUN}@latticepost.test`, EVE = `eve.${RUN}@latticepost.test`;
const SECRET_TEXT = 'Downlink keys rotate at 22:00 UTC, payload bay code 7731';
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) process.exitCode = 1; };

const procs = [];
function start(cmd, args, cwd, env) {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => process.env.E2E_VERBOSE && process.stdout.write(`[${path.basename(cwd)}] ${d}`));
  p.stderr.on('data', (d) => process.env.E2E_VERBOSE && process.stderr.write(`[${path.basename(cwd)}] ${d}`));
  procs.push(p); return p;
}
async function waitHttp(url, ms = 60000) {
  const t = Date.now();
  while (Date.now() - t < ms) { try { await fetch(url); return; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  throw new Error('timeout waiting for ' + url);
}

const hub = startMailhub();
let browser;
try {
  start(process.execPath, ['dist/server.js'], path.join(root, 'SIH_BACKEND'), {
    PORT: '8000', MONGO_URL, NEXTAUTH_SECRET: SECRET, NEXTAUTH_URL: APP,
    MAIL_TRANSPORT: 'smtp', SMTP_HOST: '127.0.0.1', SMTP_PORT: '2525', CORS_ORIGINS: APP,
  });
  start(process.execPath, [path.join(root, 'Qumail/node_modules/next/dist/bin/next'), 'start', '-p', '3000'], path.join(root, 'Qumail'), {
    NEXTAUTH_SECRET: SECRET, NEXTAUTH_URL: APP, NODE_ENV: 'production',
  });
  await waitHttp('http://127.0.0.1:8000/api/health');
  await waitHttp(APP + '/login');

  const executablePath = process.env.CHROMIUM_PATH || undefined;
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const dialogs = [];
  async function userContext(email) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const token = await encode({ secret: SECRET, token: { name: email.split('@')[0], email, sub: email, accessToken: 'e2e-not-a-real-token', provider: 'google', accessTokenExpires: Date.now() + 864e5 } });
    await ctx.addCookies([{ name: 'next-auth.session-token', value: token, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax' }]);
    // The dashboard reads mail from Gmail through /api/gmail/messages; serve it from the local hub.
    await ctx.route('**/api/gmail/**', async (route) => {
      if (route.request().url().includes('/api/gmail/messages')) {
        try {
          const r = await fetch(`http://127.0.0.1:2526/messages?user=${encodeURIComponent(email)}`);
          return await route.fulfill({ status: 200, contentType: 'application/json', body: await r.text() });
        } catch { return route.abort().catch(() => {}); }
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    const page = await ctx.newPage();
    page.on('dialog', async (d) => { dialogs.push(`${email}: ${d.message()}`); await d.accept(); });
    page.on('pageerror', (e) => console.log(`[${email} pageerror]`, e.message));
    return page;
  }

  const alice = await userContext(ALICE), bob = await userContext(BOB);

  for (const [page, email, pass] of [[alice, ALICE, 'alice-passphrase-1'], [bob, BOB, 'bob-passphrase-22']]) {
    await page.goto(APP + '/pq-keys');
    await page.getByPlaceholder('Passphrase (8+ characters)').fill(pass);
    await page.getByPlaceholder('Repeat passphrase').fill(pass);
    await page.getByRole('button', { name: 'Create keys' }).click();
    await page.getByText('Keys created and published', { exact: false }).waitFor({ timeout: 30000 });
    check(`${email} creates keys in the browser and publishes the public half`, true);
  }

  // Alice looks Bob up and pins his key
  await alice.getByPlaceholder('contact@example.com').fill(BOB);
  await alice.getByRole('button', { name: 'Look up' }).click();
  await alice.getByText(`Pinned ${BOB}`, { exact: false }).waitFor({ timeout: 15000 });
  check('Alice looks up and pins Bob\'s key (shows a safety number)', true);

  // Private keys never left the browser: localStorage holds only a sealed key file
  const ls = await alice.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  const keyfile = JSON.parse(ls[`latticepost.pq.keyfile.${ALICE}`] || '{}');
  check('Alice\'s secret keys are stored sealed (no raw seed in storage)',
    keyfile.kdf?.alg === 'scrypt' && !!keyfile.ct && !Object.values(ls).some((v) => String(v).includes('dsaSeed') || String(v).includes('kemSk')));

  // Compose and send with Post-Quantum E2E (client-side navigation keeps keys unlocked)
  await alice.getByRole('link', { name: 'Back to mail' }).click();
  await alice.waitForURL('**/dashboard');
  await alice.getByRole('button', { name: /Compose/ }).first().click();
  const rcpt = alice.getByPlaceholder('Add recipients...');
  await rcpt.fill(BOB); await rcpt.press('Enter');
  await alice.getByPlaceholder('Enter subject').fill('Launch ops update');
  await alice.getByPlaceholder('Type your message here...').fill(SECRET_TEXT);
  await alice.getByText('Post-Quantum E2E', { exact: true }).click();
  await alice.getByRole('button', { name: /^Send$/ }).click();
  const t0 = Date.now();
  while (!hub.store.length && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 300));
  const sent = hub.store[0];
  check('mail reached the SMTP server', !!sent, dialogs.join(' | '));
  if (!sent) throw new Error('no mail sent');
  check('outgoing mail is PQ-armoured', sent.text.includes('-----BEGIN LATTICEPOST PQ MESSAGE-----'));
  check('message text and subject are not visible to the mail server', !sent.raw.includes(SECRET_TEXT) && !sent.raw.includes('Launch ops update'));
  check('outer subject is generic', sent.subject === 'LatticePost encrypted message', sent.subject);

  // Bob opens the dashboard fresh (keys locked), opens the mail, unlocks inline, decrypts
  await bob.goto(APP + '/dashboard');
  await bob.getByText('LatticePost encrypted message').first().click();
  await bob.getByRole('button', { name: 'Decrypt message' }).click();
  await bob.getByLabel('Post-quantum key passphrase').fill('wrong-passphrase');
  await bob.getByRole('button', { name: 'Unlock and decrypt' }).click();
  await bob.getByText('Wrong passphrase').waitFor({ timeout: 20000 });
  check('a wrong passphrase is rejected', true);
  await bob.getByLabel('Post-quantum key passphrase').fill('bob-passphrase-22');
  await bob.getByRole('button', { name: 'Unlock and decrypt' }).click();
  await bob.getByText('Signature verified (ML-DSA-65)', { exact: false }).waitFor({ timeout: 30000 });
  const shown = await bob.locator('body').innerText();
  check('Bob sees the decrypted text', shown.includes(SECRET_TEXT));
  check('Bob sees the decrypted subject', shown.includes('Subject: Launch ops update'));
  check('Bob sees sender verification and forward secrecy', shown.includes(`from ${ALICE}`) && shown.includes('forward-secret prekey'));
  await bob.screenshot({ path: path.join(here, 'bob-decrypted.png') });

  // Regression: the original server-side AES mode still works end to end, and only for the addressee
  await alice.getByRole('button', { name: /Compose/ }).first().click();
  const r2 = alice.getByPlaceholder('Add recipients...');
  await r2.fill(BOB); await r2.press('Enter');
  await alice.getByPlaceholder('Enter subject').fill('Legacy mode check');
  await alice.getByPlaceholder('Type your message here...').fill('legacy hello');
  await alice.getByText('AES (demo)', { exact: true }).click();
  const before = hub.store.length;
  await alice.getByRole('button', { name: /^Send$/ }).click();
  const t1 = Date.now();
  while (hub.store.length === before && Date.now() - t1 < 20000) await new Promise((r) => setTimeout(r, 300));
  const legacy = hub.store[hub.store.length - 1];
  check('legacy AES mode still sends (server-side, labelled not confidential)', legacy?.text.includes('"confidential":false'));
  await bob.goto(APP + '/dashboard');
  await bob.getByText('Legacy mode check').first().click();
  await bob.getByRole('button', { name: 'Decrypt message' }).click();
  await bob.getByText('legacy hello').first().waitFor({ timeout: 20000 });
  check('legacy AES mode decrypts for the addressee', true);

  // A third person who gets the same mail (e.g. a leaked copy) cannot read it
  const eve = await userContext(EVE);
  await eve.goto(APP + '/pq-keys');
  await eve.getByPlaceholder('Passphrase (8+ characters)').fill('eve-passphrase-333');
  await eve.getByPlaceholder('Repeat passphrase').fill('eve-passphrase-333');
  await eve.getByRole('button', { name: 'Create keys' }).click();
  await eve.getByText('Keys created and published', { exact: false }).waitFor({ timeout: 30000 });
  // the same mail lands in Eve's inbox (forwarded / leaked copy)
  hub.store.push({ ...sent, id: 'm-leak', to: [EVE], toText: EVE, date: Date.now() });
  await eve.goto(APP + '/dashboard');
  await eve.getByText('LatticePost encrypted message').first().click();
  await eve.getByRole('button', { name: 'Decrypt message' }).click();
  await eve.getByLabel('Post-quantum key passphrase').fill('eve-passphrase-333');
  await eve.getByRole('button', { name: 'Unlock and decrypt' }).click();
  await eve.getByText('not encrypted to your key', { exact: false }).waitFor({ timeout: 20000 });
  check('a non-recipient cannot decrypt a leaked copy', !(await eve.locator('body').innerText()).includes(SECRET_TEXT));

} catch (e) {
  check('unexpected error', false, e.stack || String(e));
} finally {
  await browser?.close().catch(() => {});
  hub.close();
  for (const p of procs) p.kill();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
}
