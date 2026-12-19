const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, session, shell } = require("electron");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");

const DESKTOP_NAME = "ML10X Desk";
const START_PORT = 4179;

app.setPath("userData", path.join(app.getPath("appData"), DESKTOP_NAME));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

/** @type {import('electron').BrowserWindow | null} */
let windowRef = null;
/** @type {import('node:child_process').ChildProcess | null} */
let serverProcess = null;
/** @type {fs.WriteStream | null} */
let serverLog = null;

function bundleRoot() {
  if (app.isPackaged) return process.resourcesPath;
  return path.join(__dirname, "..", "desktop-build");
}

function dataDirectory() {
  return path.join(app.getPath("userData"), "data");
}

function openServerLog() {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  serverLog = fs.createWriteStream(path.join(app.getPath("userData"), "server.log"), { flags: "a" });
  serverLog.write(`\n--- ${new Date().toISOString()} ---\n`);
}

function writeServerLog(chunk) {
  serverLog?.write(chunk);
}

function seedDatabase(nodeExe) {
  const target = path.join(dataDirectory(), "ml10x-desk.sqlite");
  if (fs.existsSync(target)) return;
  fs.mkdirSync(dataDirectory(), { recursive: true });
  const seed = path.join(bundleRoot(), "seed", "ml10x-desk.sqlite");
  if (fs.existsSync(seed)) {
    fs.copyFileSync(seed, target);
    return;
  }
  // Create the file before the server starts so the first API calls do not
  // race each other on a brand-new database.
  const created = spawnSync(
    nodeExe,
    ["-e", "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.env.ML10X_DB_FILE); db.close();"],
    {
      windowsHide: true,
      stdio: "ignore",
      env: { ...process.env, ML10X_DB_FILE: target },
    },
  );
  if (created.status !== 0) throw new Error("Could not create the desk database.");
}

/** Windows lets 127.0.0.1 be bound on a port another program holds on every address. Ask it. */
function answers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (taken) => {
      socket.destroy();
      resolve(taken);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function freePort(start) {
  const taken = await answers(start);
  return new Promise((resolve, reject) => {
    const next = () => {
      if (start >= START_PORT + 20) reject(new Error("No free port for the desk server."));
      else resolve(freePort(start + 1));
    };
    if (taken) {
      next();
      return;
    }
    const probe = net.createServer();
    probe.once("error", next);
    probe.once("listening", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : start;
      probe.close(() => resolve(port));
    });
    probe.listen(start, "127.0.0.1");
  });
}

function waitForServer(port) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (serverProcess?.exitCode !== null && serverProcess?.exitCode !== undefined) {
        reject(new Error("The desk server stopped before the window opened."));
        return;
      }
      const request = http.get({ hostname: "127.0.0.1", port, path: "/", timeout: 1000 }, (response) => {
        response.resume();
        if (response.statusCode && response.statusCode < 500) resolve(undefined);
        else retry();
      });
      request.on("error", retry);
      request.on("timeout", () => {
        request.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - started > 45000) reject(new Error("The desk server did not start."));
      else setTimeout(attempt, 200);
    };
    attempt();
  });
}

/**
 * The server ends when its stdin closes, which Windows does even if this app is
 * killed. Left running, it would hold the port, and the next start would move to
 * another one, where the browser settings (skin, hidden names) are not found.
 */
const SERVER_BOOT =
  "process.stdin.on('end',()=>process.exit()).on('error',()=>process.exit()).resume();require(process.env.ML10X_SERVER_JS)";

async function startServer() {
  const root = bundleRoot();
  const nodeExe = path.join(root, "node", process.platform === "win32" ? "node.exe" : "node");
  const standalone = path.join(root, "standalone");
  const serverJs = path.join(standalone, "server.js");
  if (!fs.existsSync(serverJs) || !fs.existsSync(nodeExe)) {
    throw new Error("The desktop bundle is missing. Run npm run desktop:build first.");
  }
  seedDatabase(nodeExe);
  const port = await freePort(START_PORT);
  serverProcess = spawn(nodeExe, ["-e", SERVER_BOOT], {
    cwd: standalone,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      ML10X_DATA_DIR: dataDirectory(),
      ML10X_SERVER_JS: serverJs,
    },
  });
  serverProcess.stdout?.on("data", writeServerLog);
  serverProcess.stderr?.on("data", writeServerLog);
  await waitForServer(port);
  return port;
}

function stopServer() {
  const child = serverProcess;
  serverProcess = null;
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  child.kill();
}

function allowMidi() {
  // Web MIDI, including SysEx, is a Chromium permission. Grant it so Connect
  // does not depend on a browser prompt the desktop window cannot show.
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === "midi" || permission === "midiSysex";
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === "midi" || permission === "midiSysex");
  });
}

function attachNavigation(win, port) {
  const ownOrigin = `http://127.0.0.1:${port}`;
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(ownOrigin)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(ownOrigin)) return;
    event.preventDefault();
    shell.openExternal(url);
  });
}

/** True when closing loses nothing, or the person decided. A page that does not answer may close. */
async function mayClose(win) {
  const state = await Promise.race([
    win.webContents.executeJavaScript("window.ml10xDeskCloseState ? window.ml10xDeskCloseState() : null", true),
    new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
  ]).catch(() => null);
  if (!state || win.isDestroyed()) return true;
  const ask = async (options) => {
    if (win.isMinimized()) win.restore();
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      title: DESKTOP_NAME,
      noLink: true,
      ...options,
    });
    return response;
  };
  if (state.restoring) {
    const response = await ask({
      message: "A restore is still running",
      detail: "Closing now can leave the pedal with only some of the backup written.",
      buttons: ["Keep open", "Close anyway"],
      defaultId: 0,
      cancelId: 0,
    });
    return response === 1;
  }
  if (!Array.isArray(state.unsaved) || state.unsaved.length === 0) return true;
  const response = await ask({
    message: "Save your changes before closing?",
    detail: state.unsaved.map((line) => `• ${line}`).join("\n"),
    buttons: ["Save", "Don't save", "Cancel"],
    defaultId: 0,
    cancelId: 2,
  });
  if (response !== 0) return response === 1;
  const saved = await win.webContents
    .executeJavaScript("window.ml10xDeskSaveAll()", true)
    .catch(() => ({ ok: false, text: "The desk did not answer." }));
  if (saved?.ok || win.isDestroyed()) return true;
  await ask({ message: "Not everything was saved", detail: saved?.text || "The desk stays open.", buttons: ["OK"] });
  return false;
}

/**
 * macOS has one menu bar for the app. Without Edit, Cmd+C, Cmd+V and Cmd+A do
 * nothing in text fields; without the app menu there is no Cmd+Q.
 */
function setMacMenu() {
  if (process.platform !== "darwin") return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]));
}

async function openDesk() {
  setMacMenu();
  openServerLog();
  allowMidi();
  let port;
  try {
    port = await startServer();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "The desk server did not start.";
    const logPath = path.join(app.getPath("userData"), "server.log");
    dialog.showErrorBox(DESKTOP_NAME, `${detail}\n\n${logPath}`);
    app.quit();
    return;
  }
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: DESKTOP_NAME,
    backgroundColor: "#2a3136",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
      // Connect waits on timers and the next frame. A covered or minimized
      // window would otherwise slow them down or stop them until it is shown.
      backgroundThrottling: false,
    },
  });
  win.removeMenu();
  windowRef = win;
  attachNavigation(win, port);
  // Ask about unsaved work, then let the page end the pedal's editor session
  // before the window goes.
  let leaving = false;
  win.on("close", async (event) => {
    event.preventDefault();
    if (leaving) return;
    leaving = true;
    if (!(await mayClose(win))) {
      leaving = false;
      return;
    }
    if (win.isDestroyed()) return;
    const giveUp = new Promise((resolve) => setTimeout(resolve, 1500));
    Promise.race([
      win.webContents.executeJavaScript("window.ml10xDeskLeave ? window.ml10xDeskLeave() : false", true),
      giveUp,
    ])
      .catch(() => {})
      // MIDIOutput.send queues the message; give it a moment to reach the pedal.
      .then(() => new Promise((resolve) => setTimeout(resolve, 150)))
      .finally(() => {
        if (!win.isDestroyed()) win.destroy();
      });
  });
  await win.loadURL(`http://127.0.0.1:${port}`);
}

const approvedBackupPaths = new Set();

ipcMain.handle("choose-backup-path", async (event, filename) => {
  const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const name = typeof filename === "string" && filename.endsWith(".json") ? filename : "ml10x-desk-backup.json";
  const chosen = await dialog.showSaveDialog(parent, {
    title: "Save backup",
    defaultPath: path.join(app.getPath("downloads"), name),
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (chosen.canceled || !chosen.filePath) return null;
  approvedBackupPaths.add(chosen.filePath);
  return chosen.filePath;
});

ipcMain.handle("copy-text", async (_event, text) => {
  if (typeof text !== "string") return false;
  await clipboard.writeText(text);
  return (await clipboard.readText()) === text;
});

ipcMain.handle("write-backup", async (_event, filePath, contents) => {
  if (typeof filePath !== "string" || !approvedBackupPaths.has(filePath)) return false;
  approvedBackupPaths.delete(filePath);
  fs.writeFileSync(filePath, typeof contents === "string" ? contents : "");
  return true;
});

ipcMain.handle("app-info", () => ({
  version: app.getVersion(),
  dataDirectory: dataDirectory(),
  serverLog: path.join(app.getPath("userData"), "server.log"),
}));

ipcMain.handle("open-data-folder", async () => {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  // shell.openPath resolves to "" on success and to an error message otherwise.
  return (await shell.openPath(app.getPath("userData"))) === "";
});

if (gotLock) {
  app.on("second-instance", () => {
    if (!windowRef) return;
    if (windowRef.isMinimized()) windowRef.restore();
    windowRef.focus();
  });

  app.whenReady().then(openDesk).catch((error) => {
    const detail = error instanceof Error ? error.message : "The desk could not open.";
    dialog.showErrorBox(DESKTOP_NAME, detail);
    app.quit();
  });

  // will-quit, not before-quit: Cmd+Q on macOS fires before-quit first, and the
  // close guard can still keep the window open (and Save needs the server).
  app.on("will-quit", stopServer);
  app.on("window-all-closed", () => {
    stopServer();
    app.quit();
  });
}
