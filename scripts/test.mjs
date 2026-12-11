#!/usr/bin/env node
// Runs test/*.test.{mjs,cjs} with node:test. GUIRO_BIN and GUIRO_CONFORMANCE
// default to .guiro/ (scripts/fetch-release.mjs). Arguments are file filters:
//   node scripts/test.mjs conformance download

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.platform === "win32" ? ".exe" : "";
const env = { ...process.env };
const localBin = join(root, ".guiro", `guiro${exe}`);
const localSuite = join(root, ".guiro", "conformance");
if (!env.GUIRO_BIN && existsSync(localBin)) env.GUIRO_BIN = localBin;
if (!env.GUIRO_CONFORMANCE && existsSync(localSuite)) env.GUIRO_CONFORMANCE = localSuite;

const missing = [];
if (!env.GUIRO_BIN) missing.push("GUIRO_BIN (a guiro binary)");
if (!env.GUIRO_CONFORMANCE) missing.push("GUIRO_CONFORMANCE (the unpacked conformance suite)");
if (missing.length) {
  console.error(`test: missing ${missing.join(" and ")}.\nRun \`node scripts/fetch-release.mjs\` (or --from <guiro dist/>) first.`);
  process.exit(1);
}

const filters = process.argv.slice(2);
const files = readdirSync(join(root, "test"))
  .filter((f) => /\.test\.(mjs|cjs)$/.test(f))
  .filter((f) => filters.length === 0 || filters.some((p) => f.includes(p)))
  .sort()
  .map((f) => join("test", f));

console.log(`test: GUIRO_BIN=${env.GUIRO_BIN}`);
console.log(`test: GUIRO_CONFORMANCE=${env.GUIRO_CONFORMANCE}`);
const res = spawnSync(process.execPath, ["--test", ...files], { cwd: root, env, stdio: "inherit" });
process.exit(res.status ?? 1);
