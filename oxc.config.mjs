// What the linter and the formatter are told, apart from the Vite configuration that hands it to
// them, so that neither evaluates a plugin or a task graph to read it.

import { PLUGINS, RULES } from "./scripts/lint/rules.mjs";

/** What no check of the source reads: what a tool wrote, and what another project owns. */
const IGNORED = [
  "**/dist/**",
  "**/.next/**",
  "**/coverage/**",
  "**/next-env.d.ts",
  "**/test-results/**",
  "**/playwright-report/**",
  "**/*.gen.ts",
  "**/.claude/**",
];

/**
 * The modules that publish another whole on purpose: the client's entries, whose surface is the module
 * they re-export, and the map's, which publishes the renderer's namespace.
 */
const BARRELS = [
  "packages/client/src/admin/index.ts",
  "packages/client/src/browser.ts",
  "packages/client/src/index.ts",
  "packages/elements/src/compose/engines/mountayaMap.ts",
];

/** Modules no manifest is of: the suites, the scripts, and what stands for a consumer's own code. */
const UNDECLARED = [
  "**/*.test.ts",
  "**/*.test.tsx",
  "**/*.test.mts",
  "**/*.test.mjs",
  "**/test/**",
  "**/scripts/**",
  // A consumer's module with no manifest of its own: the workspace links every package at the root.
  "tests/consumer/exact/**",
  // The manifest beside these is the application before the SDK is installed. The install line of a
  // package's README brings every package they name, which is what the leg proves.
  "tests/install/commonjs/src/sharedProvider.cjs",
  "tests/install/esbuild/src/main.ts",
  "tests/install/next/src/app/flight/Flight.tsx",
];

export const lint = {
  // Every rule is named in `rules`, so a release that moves one between categories changes nothing.
  categories: { correctness: "off" },
  env: { browser: true, es2024: true, node: true },
  ignorePatterns: IGNORED,
  jsPlugins: ["./scripts/lint/plugin.mjs"],
  options: { denyWarnings: true, reportUnusedDisableDirectives: "error" },
  overrides: [
    { files: BARRELS, rules: { "mountaya/no-re-export-all": "off" } },
    { files: UNDECLARED, rules: { "mountaya/no-undeclared-dependencies": "off" } },
    {
      // A suite writes what a caller in JavaScript may: `Object(refusal)` to read a thrown value.
      // `mountaya/new-for-builtins` still holds the built-ins that are nothing without `new`.
      files: ["**/*.test.*", "**/*.bench.ts"],
      rules: { "unicorn/new-for-builtins": "off" },
    },
  ],
  plugins: PLUGINS,
  rules: {
    ...RULES,
    "mountaya/no-undeclared-dependencies": "error",
    "mountaya/no-extra-effect-deps": "error",
    "mountaya/no-hook-in-default": "error",
    "mountaya/no-re-export-all": "error",
    "mountaya/sort-exports": ["error", { own: ["@mountaya"] }],
    "react/exhaustive-deps": ["error", { additionalHooks: "^useInsertionEffect$" }],
    "react/rules-of-hooks": "error",
  },
};

export const fmt = {
  // A text inside a template literal is a value, and formatting it would change it.
  embeddedLanguageFormatting: "off",
  ignorePatterns: [
    ...IGNORED,
    // The order of a manifest's `exports` is read by Node, and the rest is npm's to write.
    "**/package.json",
    "**/package-lock.json",
    // Prose and what other tools render.
    "**/*.{md,mdx,yml,yaml,toml,html}",
    ".codex/**",
    ".cursor/**",
    ".mcp.json",
    ".agents/**",
    "skills-lock.json",
  ],
  printWidth: 100,
  // Node's modules, then packages, then this family's own, then paths, a blank line between each.
  sortImports: {
    customGroups: [{ elementNamePattern: ["@mountaya/**"], groupName: "mountaya" }],
    groups: ["builtin", "external", "mountaya", ["parent", "sibling", "index"], "unknown"],
    newlinesBetween: true,
  },
  sortPackageJson: false,
};
