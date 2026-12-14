import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(projectRoot, "dist-desktop", "win-unpacked");
const target = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "Programs", "ML10X Desk");
const exe = path.join(target, "ML10X Desk.exe");

if (!fs.existsSync(path.join(source, "ML10X Desk.exe"))) {
  console.error("dist-desktop/win-unpacked is missing. Run npm run dist:win.");
  process.exit(1);
}

fs.cpSync(source, target, { recursive: true, dereference: true });

const shortcut = path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "ML10X Desk.lnk");
const command = `
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut(${JSON.stringify(shortcut)})
$link.TargetPath = ${JSON.stringify(exe)}
$link.WorkingDirectory = ${JSON.stringify(target)}
$link.Description = "Desk for a Morningstar ML10X"
$link.Save()
`;
const created = spawnSync("powershell", ["-NoProfile", "-Command", command], { stdio: "inherit" });
if (created.status !== 0) process.exit(created.status ?? 1);

console.log(`Installed ML10X Desk to ${target}`);
console.log(`Start menu shortcut: ${shortcut}`);
