import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The About card shows this. Read at build time; the config runs from the project root.
const { version } = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as { version: string };

const nextConfig: NextConfig = {
  env: {
    ML10X_DESK_VERSION: version,
  },
  // Desktop installs set DESKTOP_BUILD so `next build` emits a standalone
  // server the Electron app can ship. A normal `npm run build` stays as it is.
  ...(process.env.DESKTOP_BUILD === "1"
    ? {
        output: "standalone" as const,
        // The database path is built from process.cwd(), so the tracer pulls in
        // project folders. Leave out the project database and the desktop build
        // output: dist-desktop holds earlier builds, each with a seeded copy of
        // the library, and tracing it nested every build inside the next one.
        // The desktop app keeps its own database in app data.
        outputFileTracingExcludes: {
          "/*": ["./data/**/*", "./dist-desktop/**/*", "./desktop-build/**/*", "**/*.sqlite"],
        },
      }
    : {}),
  // The dev server treats localhost as its own origin. Browsers opening
  // 127.0.0.1 are a different origin and must be allowed or the client
  // never hydrates.
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
