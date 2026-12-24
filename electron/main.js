// electron/main.js (dev loads http://localhost:3000; prod loads build)
const path = require("path");
const { app, BrowserWindow } = require("electron");
const isDev = process.env.NODE_ENV === "development";
function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (isDev) {
    win.loadURL("http://localhost:3000");
    win.webContents.openDevTools();
  } else {
    win.loadFile(path.join(__dirname, "..", "frontend", "build", "index.html"));
  }
}
app.whenReady().then(createWindow);
