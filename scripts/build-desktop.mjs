import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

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
copyTree(path.join(projectRoot, "public"), path.join(standaloneDest, "public"));
copyTree(path.join(projectRoot, ".next", "static"), path.join(standaloneDest, ".next", "static"));

const nodeDir = path.join(buildRoot, "node");
fs.mkdirSync(nodeDir, { recursive: true });
fs.copyFileSync(process.execPath, path.join(nodeDir, "node.exe"));

const seedDirectory = path.join(buildRoot, "seed");
fs.mkdirSync(seedDirectory, { recursive: true });
const projectDatabase = path.join(projectRoot, "data", "ml10x-desk.sqlite");
if (fs.existsSync(projectDatabase)) {
  snapshotDatabase(projectDatabase, path.join(seedDirectory, "ml10x-desk.sqlite"));
  console.log("Seeded the desktop database from data/ml10x-desk.sqlite");
} else {
  console.log("No project database to seed. The desktop app will create an empty one.");
}

console.log(`Desktop bundle ready at ${buildRoot}`);
