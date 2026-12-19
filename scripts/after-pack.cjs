const fs = require("node:fs");
const path = require("node:path");

// electron-builder leaves out node_modules when it copies extra resources.
// The standalone server needs that folder beside server.js.
module.exports = async function afterPack(context) {
  const source = path.join(__dirname, "..", "desktop-build", "standalone", "node_modules");
  // On macOS extra resources sit inside the bundle, not beside the executable.
  const resources =
    context.electronPlatformName === "darwin"
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
      : path.join(context.appOutDir, "resources");
  const standalone = path.join(resources, "standalone");
  fs.cpSync(source, path.join(standalone, "node_modules"), { recursive: true, dereference: true });
  fs.rmSync(path.join(standalone, "desktop-build"), { recursive: true, force: true });
};
