// Writes the licences of what the desktop app ships: every package in the
// standalone server's node_modules, the bundled Node binary, and the fonts.
// Electron and Chromium put their own LICENSE.electron.txt and
// LICENSES.chromium.html next to the app's exe.
import fs from "node:fs";
import path from "node:path";

const LICENSE_FILES = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;

const FONTS = ["Sora", "IBM Plex Mono", "Rajdhani", "Share Tech Mono", "Barlow Condensed"];

function packageDirectories(nodeModules) {
  const found = [];
  if (!fs.existsSync(nodeModules)) return found;
  for (const entry of fs.readdirSync(nodeModules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const full = path.join(nodeModules, entry.name);
    if (entry.name.startsWith("@")) {
      for (const scoped of fs.readdirSync(full, { withFileTypes: true })) {
        if (scoped.isDirectory()) found.push(path.join(full, scoped.name));
      }
    } else {
      found.push(full);
    }
  }
  // Nested copies a package keeps for itself.
  for (const directory of [...found]) found.push(...packageDirectories(path.join(directory, "node_modules")));
  return found;
}

function licenceText(directory) {
  const file = fs.readdirSync(directory).find((name) => LICENSE_FILES.test(name));
  return file ? fs.readFileSync(path.join(directory, file), "utf8").trim() : null;
}

/**
 * @param {{ standalone: string, nodeExe: string, output: string, projectNodeModules?: string }} where
 * @returns {number} how many packages are listed
 */
export function writeThirdPartyNotices({ standalone, nodeExe, output, projectNodeModules }) {
  const seen = new Map();
  for (const directory of packageDirectories(path.join(standalone, "node_modules"))) {
    const manifestPath = path.join(directory, "package.json");
    if (!fs.existsSync(manifestPath)) continue;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    } catch {
      continue;
    }
    if (!manifest.name || !manifest.version) continue;
    const key = `${manifest.name}@${manifest.version}`;
    if (seen.has(key)) continue;
    const licence = typeof manifest.license === "string" ? manifest.license : manifest.license?.type ?? "see text";
    // The standalone trace keeps only the files the server runs, so the licence
    // file is often missing there. The same package in the project has it.
    let text = licenceText(directory);
    if (!text && projectNodeModules) {
      const original = path.join(projectNodeModules, ...manifest.name.split("/"));
      const originalManifest = path.join(original, "package.json");
      if (fs.existsSync(originalManifest) && JSON.parse(fs.readFileSync(originalManifest, "utf8")).version === manifest.version) {
        text = licenceText(original);
      }
    }
    seen.set(key, { key, licence, text });
  }

  const packages = [...seen.values()].sort((a, b) => a.key.localeCompare(b.key));
  const lines = [
    "ML10X Desk — third-party notices",
    "",
    "ML10X Desk is an unofficial editor for the Morningstar ML10X. It is not made,",
    "endorsed, or supported by Morningstar Engineering.",
    "",
    "Electron and Chromium: see LICENSE.electron.txt and LICENSES.chromium.html in",
    "the folder where ML10X Desk is installed.",
    "",
    `Fonts (SIL Open Font License 1.1, served with the app): ${FONTS.join(", ")}.`,
    "Licence text: https://openfontlicense.org",
    "",
    "Pedal photo search (optional, off by default): the catalog and photos come from",
    "Pedal Playground (https://www.pedalplayground.com), collected by the Pedal",
    "Playground project and its contributors",
    "(https://github.com/PedalPlayground/pedalplayground). They are downloaded only",
    "when you turn on \"Search pedal photos online\" in App settings, and are not",
    "shipped with ML10X Desk. ML10X Desk is not part of Pedal Playground.",
    "",
  ];

  const nodeLicence = path.join(path.dirname(nodeExe), "LICENSE");
  lines.push("=".repeat(72), `Node.js ${process.version} (resources/node/${process.platform === "win32" ? "node.exe" : "node"})`, "=".repeat(72));
  lines.push(
    fs.existsSync(nodeLicence)
      ? fs.readFileSync(nodeLicence, "utf8").trim()
      : `MIT License and bundled third-party licences: https://github.com/nodejs/node/blob/${process.version}/LICENSE`,
    "",
  );

  for (const item of packages) {
    lines.push("=".repeat(72), `${item.key} — ${item.licence}`, "=".repeat(72));
    lines.push(item.text ?? "No licence file in the package. See the licence named above.", "");
  }

  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, lines.join("\n"));
  return packages.length;
}
