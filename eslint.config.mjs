import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // React Compiler rules describe code React Compiler can compile. This app does
  // not enable it (next.config.ts has no `reactCompiler`). The board deliberately
  // mirrors props into refs during render for its pointer handlers, and the hooks
  // sync form state from a device read. Those reports stay visible as warnings
  // instead of failing `npm run lint`; the list is the work before turning the
  // compiler on.
  {
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      "react-hooks/refs": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
    },
  },
  {
    files: ["electron/**/*.cjs", "scripts/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "desktop-build/**",
    "dist-desktop/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
