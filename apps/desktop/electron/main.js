const fs = require('node:fs');
const { writeFile } = require('node:fs/promises');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, protocol, safeStorage, session, shell } = require('electron');
const { createAgentBridge } = require('./agent-bridge');
const { BackendManager, JVM_OPTIONS } = require('./backend-manager');
const { loadEncryptionKey } = require('./encryption-key');
const { createFastStart } = require('./fast-start');
const { createChosenFiles } = require('./chosen-files');
const { createHandlers, registerIpc } = require('./ipc');
const { createTransfer } = require('./project-folder');
const { connectOverUsb } = require('./adb');
const { createUpdates } = require('./updates');
const { SCHEME, ORIGIN, createRendererHandler } = require('./renderer-protocol');

// Development overrides are ignored in an installed app.
const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const devUserDataDir = app.isPackaged ? undefined : process.env.REQO_USER_DATA_DIR;
if (devUserDataDir) app.setPath('userData', path.resolve(devUserDataDir));
else moveFormerData();

const rendererOrigin = devServerUrl ? new URL(devServerUrl).origin : ORIGIN;

let mainWindow = null;
let agent = null;

/**
 * The app was called FlowForge, and its data is in a folder of that name. Moves it to the new one, once. If it cannot be
 * moved, such as while the old version still runs, the old folder is used as it is, so nothing seems lost.
 */
function moveFormerData() {
  const current = app.getPath('userData');
  const former = path.join(path.dirname(current), 'FlowForge');
  if (fs.existsSync(current) || !fs.existsSync(former)) return;
  try {
    fs.renameSync(former, current);
  } catch (error) {
    console.warn(`Could not move ${former} to ${current}, so it is used where it is: ${error.message}`);
    app.setPath('userData', former);
  }
}

/** Asks where to save a file, then writes it. Gives whether it was saved. */
async function saveFile({ title, defaultName, filters, content }) {
  const options = { title, defaultPath: path.join(app.getPath('downloads'), defaultName), filters };
  const { canceled, filePath } = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  if (canceled || !filePath) return false;
  await writeFile(filePath, content, 'utf8');
  return true;
}
const transfer = createTransfer({
  showOpenDialog: (options) => (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options)),
});
const chosenFiles = createChosenFiles({
  file: () => path.join(app.getPath('userData'), 'chosen-files.json'),
  showOpenDialog: (options) => (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options)),
});
let backend = null;
let backendStopped = false;

protocol.registerSchemesAsPrivileged([
  // corsEnabled lets the playground's sandboxed preview, which has no origin, load the app's scripts. Only scripts
  // allow that, by the header renderer-protocol.js gives them.
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// Two instances would run two backends against one database.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', stopBackendBeforeQuit);
  app.whenReady().then(launch);
}

function launch() {
  // The default menu's Ctrl+W closes the whole window, and Ctrl+R reloads it. macOS needs a menu for copy and paste.
  if (process.platform !== 'darwin' && !devServerUrl) Menu.setApplicationMenu(null);
  // Copying text is the only browser permission the page needs.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(permission === 'clipboard-sanitized-write'),
  );
  protocol.handle(SCHEME, createRendererHandler(path.join(__dirname, '..', 'dist')));

  const paths = backendPaths();
  // Tests start Reqo many times with a fresh folder, so they turn it off where they do not test it.
  const fastStart =
    process.env.REQO_FAST_START === 'off'
      ? null
      : createFastStart({
          ...paths,
          cacheDir: path.join(app.getPath('userData'), 'backend-cache'),
          jvmOptions: JVM_OPTIONS,
          log: (line) => console.log(`[fast start] ${line}`),
        });
  app.on('will-quit', () => fastStart?.cancel());
  backend = new BackendManager({
    ...paths,
    ...(fastStart && { launchArgs: fastStart.launchArgs }),
    getEncryptionKey: () => loadEncryptionKey(path.join(app.getPath('userData'), 'credentials.key'), safeStorage),
    log: (line) => console.log(`[backend] ${line}`),
  });
  backend.on('status', (status) => {
    // After the first start, without slowing it, at low priority.
    if (status.state === 'ready') setTimeout(() => fastStart?.prepare(), 5000).unref();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('backend:status-changed', status);
    }
  });
  agent = createAgent();
  const updates = createUpdates({
    file: path.join(app.getPath('userData'), 'update-settings.json'),
    currentVersion: app.getVersion(),
    packaged: app.isPackaged,
    openExternal: (url) => shell.openExternal(url),
    onFound: (latest) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('updates:found', latest);
    },
  });
  registerIpc({ ipcMain, backend, nativeTheme, allowedOrigin: rendererOrigin, saveFile, agent, files: chosenFiles, transfer, usb: { connect: (state) => connectOverUsb(state) }, updates });
  // Once the app has settled, so the start stays as fast.
  setTimeout(() => updates.check(), 15_000).unref();

  createWindow();
  backend.start();
  agent.restore();
}

/**
 * AI assistants' access to Reqo, through its MCP server (apps/mcp). Off until the user turns it on in Settings, and
 * remembered. While on, agent.json in the user data folder tells the MCP server how to connect.
 */
function createAgent() {
  const settingsFile = path.join(app.getPath('userData'), 'agent-settings.json');
  const bridge = createAgentBridge({
    handlers: createHandlers(backend, nativeTheme, null, chosenFiles),
    file: path.join(app.getPath('userData'), 'agent.json'),
    onChange: (operation) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('workspace:changed', operation);
    },
    log: (line) => console.log(`[agent] ${line}`),
  });
  const serverPath = app.isPackaged
    ? path.join(process.resourcesPath, 'mcp', 'server.mjs')
    : path.join(__dirname, '..', '..', 'mcp', 'server.mjs');
  const state = () => ({ enabled: bridge.running, serverPath, connectionFile: path.join(app.getPath('userData'), 'agent.json') });
  return {
    bridge,
    state,
    async setEnabled(enabled) {
      await writeFile(settingsFile, JSON.stringify({ enabled }), 'utf8');
      await (enabled ? bridge.start() : bridge.stop());
      return state();
    },
    /** Starts it if it was on, and otherwise removes what a crash may have left. */
    async restore() {
      let enabled = false;
      try {
        enabled = JSON.parse(fs.readFileSync(settingsFile, 'utf8')).enabled === true;
      } catch {
        // Never turned on.
      }
      await (enabled ? bridge.start() : bridge.stop()).catch((error) => console.warn(`[agent] ${error.message}`));
    },
  };
}

function backendPaths() {
  const executable = process.platform === 'win32' ? 'java.exe' : 'java';
  const dataDir = path.join(app.getPath('userData'), 'data');
  if (app.isPackaged) {
    return {
      javaPath: path.join(process.resourcesPath, 'jre', 'bin', executable),
      jarPath: path.join(process.resourcesPath, 'backend', 'reqo-backend.jar'),
      dataDir,
    };
  }
  const javaHome = process.env.REQO_JAVA_HOME;
  return {
    javaPath: javaHome ? path.join(javaHome, 'bin', executable) : executable,
    jarPath: runCopy(path.join(__dirname, '..', '..', 'backend', 'target', 'reqo-backend.jar')),
    dataDir,
  };
}

/**
 * In development, the backend runs from a copy of the built JAR, so Maven can build a new one while Reqo runs, on
 * every system. The next start of Reqo picks the new one up. The copy keeps the JAR's time, which fast starts go by.
 */
function runCopy(jar) {
  const copy = path.join(app.getPath('userData'), 'dev-backend', 'reqo-backend.jar');
  try {
    const built = fs.statSync(jar);
    const kept = fs.existsSync(copy) ? fs.statSync(copy) : null;
    if (!kept || kept.size !== built.size || kept.mtimeMs !== built.mtimeMs) {
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(jar, `${copy}.part`);
      fs.utimesSync(`${copy}.part`, built.atime, built.mtime);
      fs.renameSync(`${copy}.part`, copy);
    }
    return copy;
  } catch (error) {
    // Such as a copy that a running backend still holds on Windows: use the JAR itself, as before.
    console.warn(`Running the backend from ${jar}: ${error.message}`);
    return jar;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0c0f' : '#eceef2',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.loadURL(devServerUrl ?? `${ORIGIN}/`);
}

/** Runs once all windows are closed, so cancelling a close leaves the backend running. */
function stopBackendBeforeQuit(event) {
  if (backendStopped || !backend) return;
  event.preventDefault();
  Promise.allSettled([agent?.bridge.stop(), backend.stop()]).finally(() => {
    backendStopped = true;
    app.quit();
  });
}
