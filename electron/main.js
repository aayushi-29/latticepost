// LatticePost desktop shell.
// Development: loads the Next.js dev server (npm run start).
// Production: starts the bundled Next.js server and backend as child processes, then loads them.
// The original loaded frontend/build/index.html, which does not exist for this Next.js app
// (it has server-side routes), so the packaged app opened a blank window.
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");

const isDev = process.env.NODE_ENV === "development";
const APP_PORT = Number(process.env.LATTICEPOST_PORT || 3000); // must match the OAuth redirect URI
const APP_URL = process.env.LATTICEPOST_URL || `http://localhost:${APP_PORT}`;
const root = path.join(__dirname, "..");
const children = [];

function waitFor(url, timeoutMs = 60000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      http.get(url, (res) => { res.resume(); resolve(); })
        .on("error", () => (Date.now() - start > timeoutMs ? reject(new Error(`Timed out waiting for ${url}`)) : setTimeout(tick, 500)));
    };
    tick();
  });
}

function startServers() {
  if (isDev || process.env.LATTICEPOST_URL) return;
  const env = { ...process.env, NODE_ENV: "production", PORT: String(APP_PORT) };
  const node = process.execPath; // Electron's own Node runtime
  const nodeEnv = { ...env, ELECTRON_RUN_AS_NODE: "1" };
  children.push(spawn(node, [path.join(root, "SIH_BACKEND", "dist", "server.js")], { cwd: path.join(root, "SIH_BACKEND"), env: { ...nodeEnv, PORT: process.env.BACKEND_PORT || "8000" }, stdio: "inherit" }));
  children.push(spawn(node, [path.join(root, "Qumail", "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(APP_PORT)], { cwd: path.join(root, "Qumail"), env: nodeEnv, stdio: "inherit" }));
}

function isAppUrl(u) {
  try { return new URL(u).origin === new URL(APP_URL).origin; } catch { return false; }
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Keep the window on the app. OAuth sign-in pages (Google / Microsoft) may open inside it;
  // any other link opens in the user's browser, and only if it is https.
  const allowedAuthHosts = ["accounts.google.com", "login.microsoftonline.com"];
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    let host = "";
    try { host = new URL(url).hostname; } catch { /* ignore */ }
    if (!isAppUrl(url) && !allowedAuthHosts.includes(host)) {
      e.preventDefault();
      if (url.startsWith("https://")) shell.openExternal(url);
    }
  });

  await waitFor(APP_URL);
  await win.loadURL(APP_URL);
  if (isDev) win.webContents.openDevTools();
  return win;
}

// preload.js exposes this; the original never registered a handler for it.
ipcMain.handle("dialog:openFile", async () => {
  const r = await dialog.showOpenDialog({ properties: ["openFile", "multiSelections"] });
  return r.canceled ? [] : r.filePaths;
});

app.whenReady().then(() => { startServers(); return createWindow(); }).catch((e) => {
  dialog.showErrorBox("LatticePost could not start", String(e && e.message || e));
  app.quit();
});
app.on("window-all-closed", () => app.quit());
app.on("quit", () => { for (const c of children) { try { c.kill(); } catch { /* already gone */ } } });
