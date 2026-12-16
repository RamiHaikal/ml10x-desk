const fs = require("node:fs");
const path = require("node:path");

// Two changes to electron-builder 26, applied before `npm run dist:setup` packs
// the setup. Each one is skipped when it is already in place, and the build stops
// if electron-builder no longer has the code it expects.
const appBuilder = path.join(__dirname, "..", "node_modules", "app-builder-lib");

function patch(file, marker, apply) {
  const target = path.join(appBuilder, file);
  const source = fs.readFileSync(target, "utf8");
  if (source.includes(marker)) return;
  const updated = apply(source);
  if (updated == null || updated === source) {
    console.error(`Could not patch ${file}. The installed app-builder-lib does not match.`);
    process.exit(1);
  }
  fs.writeFileSync(target, updated);
  console.log(`Patched ${file}.`);
}

// 1. Uninstaller stub. To make the uninstaller, electron-builder runs a stub of
// the setup it just compiled. On Rami's PC any NSIS setup started from drive L:
// (where this repo lives) stops with "Error writing temporary file" and exit code
// 2; the same file runs from drive C:, with or without spaces in the path.
// electron-builder also starts that stub with an environment holding only
// __COMPAT_LAYER, so it has no TEMP. Copy the stub to the system temp folder,
// start it there with the full environment, and delete the copy afterwards.
{
  const marker = "ml10x-nsis-stub-";
  const indent = "            ";
  const fixed = [
    "const wineVm = new WineVm_1.WineVmManager((_a = packager.config.toolsets) === null || _a === void 0 ? void 0 : _a.wine);",
    `const stubDir = fs.mkdtempSync(path.join(require("os").tmpdir(), "${marker}"));`,
    "try {",
    '    const stubExe = path.join(stubDir, "Setup.exe");',
    "    fs.copyFileSync(installerPath, stubExe);",
    '    await wineVm.exec(stubExe, [], { cwd: stubDir, env: { ...process.env, __COMPAT_LAYER: "RunAsInvoker" } });',
    "}",
    "finally {",
    "    fs.rmSync(stubDir, { recursive: true, force: true });",
    "}",
  ].join(`\n${indent}`);
  const wineLine = "const wineVm = new WineVm_1.WineVmManager((_a = packager.config.toolsets) === null || _a === void 0 ? void 0 : _a.wine);";
  // The stock launch line, and the launch lines of two earlier versions of this patch.
  const launchEnds = [
    'await wineVm.exec(installerPath, [], { env: { __COMPAT_LAYER: "RunAsInvoker" } });',
    'await wineVm.exec(installerPath, [], { env: { ...process.env, __COMPAT_LAYER: "RunAsInvoker" } });',
    'await wineVm.exec(stubExe, [], { cwd: stubDir, env: { ...process.env, __COMPAT_LAYER: "RunAsInvoker" } });',
  ];
  patch(path.join("out", "targets", "nsis", "NsisTarget.js"), marker, (source) => {
    const start = source.indexOf(wineLine);
    if (start < 0) return null;
    const end = Math.min(...launchEnds.map((line) => {
      const at = source.indexOf(line, start);
      return at < 0 ? Infinity : at + line.length;
    }));
    if (!Number.isFinite(end) || end - start > 2000) return null;
    return source.slice(0, start) + fixed + source.slice(end);
  });
}

// 2. Progress bar. The setup unpacks the app with Nsis7z::Extract, which takes
// over the installer's progress bar: it drops to 0, fills to 100%, then jumps
// back when the install continues. When scripts/installer.nsh defines
// ML10X_EXTRACT_CALLBACK, unpack with ExtractWithCallback between
// ml10xExtractStart and ml10xExtractEnd. Those hide the bar from the plugin for
// the unpack, and the callback reports progress as text.
{
  const marker = "ml10xExtractEnd";
  const head = '  SetOutPath "$PLUGINSDIR\\7z-out"\n';
  const tail = "  Pop $R0\n";
  const fixed = [
    "  !ifdef ML10X_EXTRACT_CALLBACK",
    "    Call ml10xExtractStart",
    "    GetFunctionAddress $R9 ml10xExtractProgress",
    '    Nsis7z::ExtractWithCallback "${FILE}" $R9',
    "    Call ml10xExtractEnd",
    "  !else",
    '    Nsis7z::Extract "${FILE}"',
    "  !endif",
    "",
  ].join("\n");
  patch(path.join("templates", "nsis", "include", "extractAppPackage.nsh"), marker, (source) => {
    // Replace everything between the 7z-out SetOutPath and the next Pop $R0: the
    // stock Nsis7z::Extract line, or an earlier version of this patch.
    const normalized = source.replace(/\r\n/g, "\n");
    const start = normalized.indexOf(head);
    if (start < 0) return null;
    const bodyStart = start + head.length;
    const end = normalized.indexOf(tail, bodyStart);
    if (end < 0) return null;
    const body = normalized.slice(bodyStart, end);
    if (!body.includes("Nsis7z::Extract") || body.length > 600) return null;
    return normalized.slice(0, bodyStart) + fixed + normalized.slice(end);
  });
}
