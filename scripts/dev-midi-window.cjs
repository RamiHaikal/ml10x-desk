/**
 * Dev-only window for checking the desk against the plugged-in ML10X.
 * Grants Web MIDI (including SysEx) and opens the already-running dev server.
 * It does not start a server and it is not part of the installed app.
 *
 *   npm run dev
 *   npm run dev:midi
 *
 * Remote debugging: http://127.0.0.1:9229
 */
const { app, BrowserWindow, session } = require("electron");
const http = require("node:http");
const path = require("node:path");

app.setPath("userData", path.join(app.getPath("temp"), "ml10x-desk-dev-midi"));

const DEV_URL = process.env.ML10X_DEV_URL || "http://127.0.0.1:4179";
const DEBUG_PORT = "9229";

if (!process.argv.some((arg) => arg.includes("remote-debugging-port"))) {
  app.commandLine.appendSwitch("remote-debugging-port", DEBUG_PORT);
}

function allowMidi() {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === "midi" || permission === "midiSysex";
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === "midi" || permission === "midiSysex");
  });
}

function devServerUp() {
  const url = new URL(DEV_URL);
  return new Promise((resolve) => {
    const request = http.get(
      { hostname: url.hostname, port: url.port, path: "/", timeout: 2000 },
      (response) => {
        response.resume();
        resolve(Boolean(response.statusCode && response.statusCode < 500));
      },
    );
    request.on("error", () => resolve(false));
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
  });
}

app.whenReady().then(async () => {
  if (!(await devServerUp())) {
    console.error(`The dev server is not running at ${DEV_URL}. Start it with npm run dev.`);
    app.exit(1);
    return;
  }
  allowMidi();
  const win = new BrowserWindow({
    width: 1280,
    height: 900,
    title: "ML10X desk",
    // Stock electron.exe carries Electron's icon; show the app's (npm run icon).
    icon: path.join(__dirname, "..", "build", "icon.ico"),
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  // The page asks before it goes with unsaved edits; Electron shows no dialog and would refuse to close.
  win.webContents.on("will-prevent-unload", (event) => event.preventDefault());
  win.webContents.on("console-message", (event) => {
    if (event.message) console.log(`page: ${event.message}`);
  });
  await win.loadURL(DEV_URL);
  const port = process.argv.some((arg) => arg.includes("remote-debugging-port"))
    ? "the port passed on the command line"
    : DEBUG_PORT;
  console.log(`Dev MIDI window open at ${DEV_URL}. Remote debugging on ${port}.`);
});

app.on("window-all-closed", () => {
  app.quit();
});
