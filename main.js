const { app, BrowserWindow, session, shell } = require('electron');
const path = require('path');

const store = require('./src/main/store');
const { registerIpc } = require('./src/main/ipc');
const config = require('./src/main/config');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      // details.html runs inside the product modal's iframe and needs the same
      // narrow bridge (wardrobe, external links). contextIsolation still holds.
      nodeIntegrationInSubFrames: true,
      preload: path.join(__dirname, 'preload.js')
    },
    backgroundColor: '#fafafa',
    show: false
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Show window when ready to prevent white flash
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Anything that isn't one of our own local pages opens in the real browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/* ===== PERMISSIONS =====
 * The face scan needs the camera and nothing else. Grant that explicitly and
 * refuse the rest, so a denial is a real decision rather than a silent default
 * (CLAUDE.md §9).
 */
function configurePermissions() {
  const ses = session.defaultSession;

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    const isOurPage = url.startsWith('file://');
    callback(isOurPage && permission === 'media');
  });

  ses.setPermissionCheckHandler((_wc, permission, origin) =>
    permission === 'media' && (origin === 'file://' || origin === 'null' || !origin)
  );
}

app.whenReady().then(async () => {
  await store.ensureDirs();
  configurePermissions();
  registerIpc();

  if (!config.hasApiKey()) {
    console.warn('[beautify] GEMINI_API_KEY is not set — AI features will show a setup prompt. See .env.example.');
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
