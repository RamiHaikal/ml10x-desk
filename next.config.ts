import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
