// Launches the real Electron main process (electron/main.js) and checks that it starts the
// bundled backend + Next.js server itself (production mode), loads the app, and blocks
// navigation away from it. Needs a display (run under xvfb-run on Linux) and ELECTRON_PATH.
import { _electron as electron } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
let ok = 0, bad = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${x ? '  ' + x : ''}`); c ? ok++ : bad++; };

const app = await electron.launch({
  executablePath: process.env.ELECTRON_PATH,
  args: ['--no-sandbox', root],
  env: { ...process.env, NODE_ENV: 'production', MONGO_URL: process.env.MONGO_URL || 'mongodb://127.0.0.1:27017',
    NEXTAUTH_SECRET: 'e2e-only-nextauth-secret-not-for-production', NEXTAUTH_URL: 'http://localhost:3000' },
  timeout: 90000,
});
try {
  const win = await app.firstWindow({ timeout: 90000 });
  await win.waitForURL(/localhost:3000/, { timeout: 90000 });
  await win.waitForLoadState('domcontentloaded');
  check('desktop app starts its own servers and loads LatticePost', (await win.title()).length >= 0, win.url());
  const health = await fetch('http://127.0.0.1:8000/api/health').then((r) => r.json()).catch(() => null);
  check('desktop app started the backend', health?.ok === true);
  await win.screenshot({ path: path.join(here, 'electron-window.png') });
  // navigation hardening: a page trying to go to another site stays put
  const before = win.url();
  await win.evaluate(() => { window.location.href = 'https://example.com/'; });
  await new Promise((r) => setTimeout(r, 1500));
  check('navigation to other sites is blocked inside the window', win.url().startsWith('http://localhost:3000'), win.url());
  const popup = await win.evaluate(() => window.open('https://example.com/') === null);
  check('pop-up windows are not opened inside the app', popup);
  const hasNode = await win.evaluate(() => typeof (window).require !== 'undefined' || typeof (window).process !== 'undefined');
  check('no Node.js access from the web page', !hasNode);
  const bridge = await win.evaluate(() => typeof (window).electronAPI?.openFileDialog);
  check('preload bridge is exposed', bridge === 'function');
} catch (e) {
  check('unexpected error', false, e.message);
} finally {
  await app.close();
  console.log(`\n${ok}/${ok + bad} checks passed`);
  process.exitCode = bad ? 1 : 0;
}
