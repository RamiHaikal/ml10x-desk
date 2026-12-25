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

/**
 * "dev", "other", or "down". The installed app serves on the same port when it
 * starts first, and a page opened on it syncs this window's board layouts into the
 * real library. Only `next dev` puts its hot-reload client in the page.
 */
function serverKind() {
  const url = new URL(DEV_URL);
  return new Promise((resolve) => {
    const request = http.get(
      { hostname: url.hostname, port: url.port, path: "/", timeout: 15000 },
      (response) => {
        let html = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          html += chunk;
        });
        response.on("error", () => resolve("down"));
        response.on("end", () => {
          if (!response.statusCode || response.statusCode >= 500) resolve("down");
          else resolve(html.includes("hmr-client") ? "dev" : "other");
        });
      },
    );
    request.on("error", () => resolve("down"));
    request.on("timeout", () => {
      request.destroy();
      resolve("down");
    });
  });
}

app.whenReady().then(async () => {
  const kind = await serverKind();
  if (kind === "other") {
    console.error(
      `${DEV_URL} is not the dev server. It is probably the installed ML10X Desk, and this window would write to its library. Close that app, then start npm run dev.`,
    );
    app.exit(1);
    return;
  }
  if (kind === "down") {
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
