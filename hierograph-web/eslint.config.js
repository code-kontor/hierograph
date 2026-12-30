//  @ts-check

import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import boundaries from "eslint-plugin-boundaries";
import importPlugin from "eslint-plugin-import-x";
import reactHooks from "eslint-plugin-react-hooks";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import unusedImports from "eslint-plugin-unused-imports";
import globals from "globals";
import tseslint from "typescript-eslint";

// Public files per guarded feature vertical (cross-vertical import surface).
// Platform layers (design-system, graphql, testing) expose all files by
// convention and are granted as whole verticals, not routed through PUBLIC.
const PUBLIC = {
  routing: ["searchCodec.ts", "uiEvents.ts"],
  frame: [
    "AppFrame.tsx",
    "CopyMenu.tsx",
    "GraphScope.tsx",
    "history.ts",
    "notice.tsx",
    "screens.ts",
    "ServerStatus.tsx",
  ],
  hierarchy: [
    "ArcSettings.tsx",
    "HierarchyLayout.tsx",
    "HierarchyTree.tsx",
    "queries.ts",
    "selection.ts",
  ],
  start: ["StartPage.tsx"],
  structure: ["StructurePage.tsx"],
  explorer: ["ExplorerPage.tsx"],
};

// Grant helper: full public surface of `type`, or an explicit subset for edges
// that intentionally consume only some of a vertical's public files.
const to = (type, only) => ({
  element: { type, fileInternalPath: only ?? PUBLIC[type] },
});

export default defineConfig([
  globalIgnores([
    "dist",
    "target",
    "eslint.config.js",
    "prettier.config.js",
    "src/graphql/generated",
    "src/routeTree.gen.ts",
    "src/testing/public",
  ]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat["recommended-latest"],
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      "unused-imports": unusedImports,
      "simple-import-sort": simpleImportSort,
      "import-x": importPlugin,
    },
    rules: {
      "unused-imports/no-unused-imports": "error",
      "simple-import-sort/imports": "error",
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/no-floating-promises": [
        "error",
        { ignoreVoid: false },
      ],
      "import-x/first": "error",
      "import-x/newline-after-import": "error",
      "import-x/no-duplicates": "error",
      // React Compiler is enabled (vite.config.ts) — manual memoization is
      // unnecessary; see CLAUDE.md, "Code Style". A genuine need for manual
      // memoization semantics requires an inline disable + justification.
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='useMemo']",
          message:
            "React Compiler is enabled — useMemo is unnecessary; write a plain expression (see CLAUDE.md, Code Style).",
        },
        {
          selector: "CallExpression[callee.name='useCallback']",
          message:
            "React Compiler is enabled — useCallback is unnecessary; write a plain function (see CLAUDE.md, Code Style).",
        },
        {
          selector:
            "CallExpression[callee.name='memo'], CallExpression[callee.object.name='React'][callee.property.name=/^(memo|useMemo|useCallback)$/]",
          message:
            "React Compiler is enabled — React.memo/manual memoization is unnecessary (see CLAUDE.md, Code Style).",
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { boundaries },
    settings: {
      // Read by eslint-plugin-boundaries (through eslint-module-utils).
      "import/resolver": {
        typescript: { project: "./tsconfig.json" },
      },
      "boundaries/include": ["src/**/*"],
      "boundaries/ignore": ["src/assets/**/*"],
      "boundaries/elements": [
        { type: "testing", pattern: "src/testing" },
        { type: "routes", pattern: "src/routes" },
        { type: "routing", pattern: "src/routing" },
        { type: "frame", pattern: "src/frame" },
        { type: "hierarchy", pattern: "src/hierarchy" },
        { type: "start", pattern: "src/start" },
        { type: "structure", pattern: "src/structure" },
        { type: "explorer", pattern: "src/explorer" },
        { type: "design-system", pattern: "src/design-system" },
        { type: "graphql", pattern: "src/graphql" },
      ],
      "boundaries/files": [
        // The app's entry: single files beside the elements' folders.
        { category: "app", pattern: ["src/main.tsx", "src/routeTree.gen.ts"] },
        // Tests, wherever they live: they also belong to their folder's element.
        {
          category: "test",
          pattern: ["src/**/*.test.*", "src/**/*.browsertest.*"],
        },
      ],
      // Captured values only under their own names in templates.
      "boundaries/legacy-templates": false,
    },
    rules: {
      "boundaries/no-unknown-files": "error",
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          message:
            "{{#if from.element.types.[0]}}{{ from.element.types.[0] }}{{else}}{{ from.file.categories.[0] }}{{/if}} must not import {{ to.element.types.[0] }} (dependency rules: docs/architecture.md)",
          // The last policy that matches a dependency decides.
          policies: [
            // app → app (main.tsx imports routeTree.gen.ts), routes, routing
            // (custom search codec), graphql, design-system
            {
              from: { file: { categories: "app" } },
              allow: {
                to: [
                  { file: { categories: "app" } },
                  { element: { type: "routes" } },
                  to("routing"),
                  { element: { type: "graphql" } },
                  { element: { type: "design-system" } },
                ],
              },
            },
            // routes → frame, screens and the tree's selection params via
            // public files, routing
            // (validateSearch codec helpers), design-system
            {
              from: { element: { type: "routes" } },
              allow: {
                to: [
                  to("frame"),
                  to("hierarchy", ["selection.ts"]),
                  to("start"),
                  to("structure"),
                  to("explorer"),
                  to("routing"),
                  { element: { type: "design-system" } },
                ],
              },
            },
            // screens → the hierarchy tree and frame via public files,
            // graphql, design-system. Screens never import each other; the
            // frame never imports a screen.
            {
              from: { element: { type: ["start", "structure", "explorer"] } },
              allow: {
                to: [
                  to("hierarchy"),
                  to("frame"),
                  { element: { type: "graphql" } },
                  { element: { type: "design-system" } },
                ],
              },
            },
            // hierarchy (the tree the screens share) → frame via public
            // files, graphql, design-system
            {
              from: { element: { type: "hierarchy" } },
              allow: {
                to: [
                  to("frame"),
                  { element: { type: "graphql" } },
                  { element: { type: "design-system" } },
                ],
              },
            },
            // frame → routing via public files, graphql, design-system
            {
              from: { element: { type: "frame" } },
              allow: {
                to: [
                  to("routing"),
                  { element: { type: "graphql" } },
                  { element: { type: "design-system" } },
                ],
              },
            },
            // design-system → design-system
            {
              from: { element: { type: "design-system" } },
              allow: { to: { element: { type: "design-system" } } },
            },
            // testing, and tests in any element → anything. Last, so that it
            // decides over the policy of a test's folder element.
            {
              from: [
                { element: { type: "testing" } },
                { file: { categories: "test" } },
              ],
              allow: { to: { element: { type: "*" } } },
            },
          ],
        },
      ],
    },
  },
]);
