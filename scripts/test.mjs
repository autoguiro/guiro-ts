#!/usr/bin/env node
// Runs test/*.test.{mjs,cjs} with node:test. HANGUI_BIN and HANGUI_CONFORMANCE
// default to .hangui/ (scripts/fetch-release.mjs). Arguments are file filters:
//   node scripts/test.mjs conformance download

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.platform === "win32" ? ".exe" : "";
const env = { ...process.env };
const localBin = join(root, ".hangui", `hangui${exe}`);
const localSuite = join(root, ".hangui", "conformance");
if (!env.HANGUI_BIN && existsSync(localBin)) env.HANGUI_BIN = localBin;
if (!env.HANGUI_CONFORMANCE && existsSync(localSuite)) env.HANGUI_CONFORMANCE = localSuite;

const missing = [];
if (!env.HANGUI_BIN) missing.push("HANGUI_BIN (a hangui binary)");
if (!env.HANGUI_CONFORMANCE) missing.push("HANGUI_CONFORMANCE (the unpacked conformance suite)");
if (missing.length) {
  console.error(`test: missing ${missing.join(" and ")}.\nRun \`node scripts/fetch-release.mjs\` (or --from <hangui dist/>) first.`);
  process.exit(1);
}

const filters = process.argv.slice(2);
const files = readdirSync(join(root, "test"))
  .filter((f) => /\.test\.(mjs|cjs)$/.test(f))
  .filter((f) => filters.length === 0 || filters.some((p) => f.includes(p)))
  .sort()
  .map((f) => join("test", f));

console.log(`test: HANGUI_BIN=${env.HANGUI_BIN}`);
console.log(`test: HANGUI_CONFORMANCE=${env.HANGUI_CONFORMANCE}`);
const res = spawnSync(process.execPath, ["--test", ...files], { cwd: root, env, stdio: "inherit" });
process.exit(res.status ?? 1);
