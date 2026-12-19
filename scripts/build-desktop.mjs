import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { writeThirdPartyNotices } from "./third-party-notices.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildRoot = path.join(projectRoot, "desktop-build");
const standaloneSource = path.join(projectRoot, ".next", "standalone");
const standaloneDest = path.join(buildRoot, "standalone");

function run(command, args, env) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: "inherit",
    env,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function copyTree(from, to) {
  fs.cpSync(from, to, { recursive: true, dereference: true });
}

function snapshotDatabase(source, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const database = new DatabaseSync(source, { readOnly: true });
  try {
    const destSql = dest.replaceAll("\\", "/").replaceAll("'", "''");
    database.exec(`VACUUM INTO '${destSql}'`);
  } finally {
    database.close();
  }
}

// A previous build can leave a prerender whose HTML still points at old CSS and JS.
// Next will keep serving that copy when the page key matches, so the desktop window
// stays on the previous UI. Drop it before compiling.
for (const stale of [
  path.join(projectRoot, ".next", "server", "route-cache"),
  path.join(projectRoot, ".next", "cache"),
]) {
  fs.rmSync(stale, { recursive: true, force: true });
}

run(process.execPath, [path.join(projectRoot, "node_modules", "next", "dist", "bin", "next"), "build"], {
  ...process.env,
  DESKTOP_BUILD: "1",
});

if (!fs.existsSync(path.join(standaloneSource, "server.js"))) {
  console.error("next build did not emit .next/standalone/server.js");
  process.exit(1);
}

fs.rmSync(buildRoot, { recursive: true, force: true });
copyTree(standaloneSource, standaloneDest);
fs.rmSync(path.join(standaloneDest, "data"), { recursive: true, force: true });
fs.rmSync(path.join(standaloneDest, "desktop-build"), { recursive: true, force: true });
fs.rmSync(path.join(standaloneDest, "dist-desktop"), { recursive: true, force: true });

// The server bundle must not carry a database or an earlier build. A traced
// dist-desktop once nested every build inside the next one, with the seeded
// library in each, past Windows path limits.
const leaks = [];
for (const entry of fs.readdirSync(standaloneDest, { recursive: true })) {
  const relative = String(entry).replaceAll("\\", "/");
  if (/\.sqlite(-wal|-shm|-journal)?$/i.test(relative) || /^(dist-desktop|desktop-build|data)(\/|$)/.test(relative)) {
    leaks.push(relative);
  }
}
if (leaks.length > 0) {
  console.error(`The desktop server bundle contains files it must not ship:\n  ${leaks.slice(0, 10).join("\n  ")}`);
  process.exit(1);
}
copyTree(path.join(projectRoot, "public"), path.join(standaloneDest, "public"));
copyTree(path.join(projectRoot, ".next", "static"), path.join(standaloneDest, ".next", "static"));

const nodeDir = path.join(buildRoot, "node");
fs.mkdirSync(nodeDir, { recursive: true });
// The window starts the server with this binary, so it must match the platform
// and architecture being packed. Build each macOS architecture on its own runner.
const nodeName = process.platform === "win32" ? "node.exe" : "node";
fs.copyFileSync(process.execPath, path.join(nodeDir, nodeName));
fs.chmodSync(path.join(nodeDir, nodeName), 0o755);

// App settings › About links to this file (served by the desk server).
const listed = writeThirdPartyNotices({
  standalone: standaloneDest,
  nodeExe: process.execPath,
  projectNodeModules: path.join(projectRoot, "node_modules"),
  output: path.join(standaloneDest, "public", "third-party-notices.txt"),
});
console.log(`Wrote third-party notices for ${listed} packages.`);

const seedDirectory = path.join(buildRoot, "seed");
fs.mkdirSync(seedDirectory, { recursive: true });
const release = process.argv.includes("--release");
const projectDatabase = path.join(projectRoot, "data", "ml10x-desk.sqlite");
if (release) {
  // A setup people download must not carry this machine's pedal library.
  console.log("Release build. The first launch creates an empty database.");
} else if (fs.existsSync(projectDatabase)) {
  snapshotDatabase(projectDatabase, path.join(seedDirectory, "ml10x-desk.sqlite"));
  console.log("Seeded the desktop database from data/ml10x-desk.sqlite");
} else {
  console.log("No project database to seed. The desktop app will create an empty one.");
}

console.log(`Desktop bundle ready at ${buildRoot}`);
