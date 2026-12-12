// The package from ESM: import of every public subpath, declarations shipped
// for both module systems.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("import of every subpath resolves to the ESM build", async () => {
  assert.match(import.meta.resolve("@autoguiro/guiro"), /index\.js$/);
  const h = await import("@autoguiro/guiro");
  for (const name of ["start", "connect", "isRunning", "launch", "ensureBinary", "Guiro", "App", "Locator", "GuiroError"]) {
    assert.equal(typeof h[name], "function", name);
  }
  assert.equal(typeof h.VERSION, "string");
  assert.equal(h.PROTOCOL, 1);
  assert.equal(typeof (await import("@autoguiro/guiro/global-setup")).default, "function");
  assert.equal(typeof (await import("@autoguiro/guiro/global-teardown")).default, "function");
  assert.equal(typeof (await import("@autoguiro/guiro/test")).withArtifacts, "function");
});

test("package.json exports: types for import and require, files exist", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.deepEqual(pkg.dependencies ?? {}, {}, "no runtime dependencies");
  assert.equal(pkg.version, readFileSync(join(root, "GUIRO_VERSION"), "utf8").trim(), "SDK version = guiro version");
  for (const [sub, spec] of Object.entries(pkg.exports)) {
    if (typeof spec === "string") continue;
    for (const kind of ["import", "require"]) {
      for (const field of ["types", "default"]) {
        const file = join(root, spec[kind][field]);
        assert.ok(existsSync(file), `${sub} ${kind}.${field}: ${file}`);
      }
    }
  }
  const cli = join(root, pkg.bin.guiro);
  assert.ok(readFileSync(cli, "utf8").startsWith("#!/usr/bin/env node"), "bin has a shebang");
});
