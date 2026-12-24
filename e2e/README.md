# End-to-end checks

`run.mjs` drives the real web app in Chromium with three users (Alice, Bob, Eve):
keys are created in the browser, published to the real backend (backed by a MongoDB-compatible
database), Alice sends a Post-Quantum E2E mail through a local SMTP server, Bob unlocks and
decrypts it in the viewer, and Eve cannot read a leaked copy. It also checks the old AES mode.
No real mail account or Google sign-in is used: sessions are minted with a test NEXTAUTH_SECRET,
and the dashboard's Gmail calls are served from the local mail hub (`mailhub.mjs`).

`electron-check.mjs` starts the desktop app in production mode (it launches the backend and
Next.js server itself) and checks the window loads and is locked down.

```
npm run build:core && npm --prefix SIH_BACKEND run build
NEXT_PUBLIC_BACKEND=http://localhost:8000/api npm --prefix Qumail run build
cd e2e && npm install --legacy-peer-deps
MONGO_URL=mongodb://127.0.0.1:27017 node run.mjs                  # CHROMIUM_PATH=... if Playwright's browser isn't installed
ELECTRON_PATH=../node_modules/electron/dist/electron xvfb-run -a node electron-check.mjs
```
