#!/usr/bin/env node
// Puts the guiro release this SDK is built for into .guiro/ (contracts.md
// §11.5): the binary for this machine and the unpacked conformance suite;
// checksums.json, when the release has one, goes to the repository root for
// scripts/generate.mjs.
//
//   node scripts/fetch-release.mjs                 # GitHub release v$(cat GUIRO_VERSION)
//   node scripts/fetch-release.mjs --from <dir>    # a local build: guiro's
//                                                  # scripts/conformance-release.sh dist/
//   node scripts/fetch-release.mjs --from <url>    # another release base address
//
// Result: .guiro/guiro[.exe] (GUIRO_BIN) and .guiro/conformance/
// (GUIRO_CONFORMANCE); scripts/test.mjs uses both when those are unset.

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { untar } from "./tar.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const version = opt("--version") ?? readFileSync(join(root, "GUIRO_VERSION"), "utf8").trim();
const from = opt("--from") ?? "https://github.com/autoguiro/guiro/releases/download";

const os = { linux: "linux", win32: "windows", darwin: "macos" }[process.platform];
const arch = { x64: "x86_64", arm64: "arm64" }[process.arch];
if (!os || !arch) {
  console.error(`fetch-release: no guiro build for ${process.platform}-${process.arch}`);
  process.exit(1);
}
const exe = os === "windows" ? ".exe" : "";
const out = join(root, ".guiro");
mkdirSync(out, { recursive: true });

const isUrl = /^https?:\/\//.test(from);
const name = `guiro-${version}-${os}-${arch}`;

async function get(file, optional = false) {
  if (isUrl) {
    const url = `${from.replace(/\/+$/, "")}/v${version}/${file}`;
    const res = await fetch(url);
    if (!res.ok) {
      if (optional && res.status === 404) return undefined;
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    console.log(`fetch-release: ${url}`);
    return Buffer.from(await res.arrayBuffer());
  }
  const path = join(from, file);
  if (!existsSync(path)) {
    if (optional) return undefined;
    throw new Error(`no ${path}`);
  }
  console.log(`fetch-release: ${path}`);
  return readFileSync(path);
}

// The binary: a release has <name>.gz; a local dist/ has the plain file.
let binary;
if (!isUrl && existsSync(join(from, name + exe))) binary = await get(name + exe);
else binary = gunzipSync(await get(`${name}.gz`));
const binPath = join(out, `guiro${exe}`);
writeFileSync(binPath, binary);
chmodSync(binPath, 0o755);

// The conformance suite.
const suiteDir = join(out, "conformance");
rmSync(suiteDir, { recursive: true, force: true });
const files = untar(gunzipSync(await get(`guiro-conformance-${version}.tar.gz`)));
const prefix = `guiro-conformance-${version}/`;
let count = 0;
for (const f of files) {
  if (f.type !== "file" || !f.name.startsWith(prefix)) continue;
  const target = join(suiteDir, f.name.slice(prefix.length));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, f.data);
  count++;
}
if (!existsSync(join(suiteDir, "cases.json"))) {
  console.error(`fetch-release: the archive has no ${prefix}cases.json`);
  process.exit(1);
}

const sums = await get("checksums.json", true);
if (sums) writeFileSync(join(root, "checksums.json"), sums);

console.log(`fetch-release: guiro ${version}`);
console.log(`  GUIRO_BIN=${binPath}`);
console.log(`  GUIRO_CONFORMANCE=${suiteDir} (${count} files)`);
console.log(sums ? "  checksums.json → scripts/generate.mjs" : "  no checksums.json (a local build)");

// Where it came from, for the record.
writeFileSync(join(out, "SOURCE"), `${from}\n${version}\n`);
