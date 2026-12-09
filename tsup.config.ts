import { defineConfig } from "tsup";

// Each public subpath is its own entry, built as ESM (.js) and CJS (.cjs) with
// declarations for both. Shared code lands in chunks, so an ESM and a CJS
// import of the package in one process are two copies of the module: keep no
// state in it that must be shared between them.
export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      "global-setup": "src/global-setup.ts",
      "global-teardown": "src/global-teardown.ts",
      test: "src/test.ts",
      // Not in package.json "exports": the package's own tests import it by path.
      internal: "src/internal.ts",
    },
    format: ["esm", "cjs"],
    target: "node18",
    platform: "node",
    dts: true,
    clean: true,
    splitting: true,
    sourcemap: false,
    shims: false,
  },
  {
    entry: { cli: "src/cli.ts" },
    format: ["cjs"],
    target: "node18",
    platform: "node",
    banner: { js: "#!/usr/bin/env node" },
    clean: false,
  },
]);
