import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";

// Screens still to move to docs/design-system.md. Remove a file when it moves; do not add one.
const notMovedYet = [
  "src/components/backup-restore.tsx",
  "src/components/connection-board.tsx",
  "src/components/controller-settings.tsx",
  "src/components/jack-card.tsx",
  "src/components/move-pedals.tsx",
  "src/components/pedal-picker.tsx",
  "src/components/preset-library.tsx",
];

const inClasses = (pattern, message) => [
  { selector: `Literal[value=/${pattern}/]`, message },
  { selector: `TemplateElement[value.raw=/${pattern}/]`, message },
];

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
  {
    files: ["src/**/*.tsx"],
    ignores: notMovedYet,
    rules: {
      "no-restricted-syntax": [
        "error",
        ...inClasses("text-\\[[0-9.]+px\\]", "Use text-2xs to text-2xl; pixel sizes ignore the skin. See docs/design-system.md."),
        ...inClasses("(^|\\s)dark:", "Every skin is dark, so dark: never applies. See docs/design-system.md."),
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="checkbox"]',
          message: "Use Checkbox from ui/checkbox. See docs/design-system.md.",
        },
      ],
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
