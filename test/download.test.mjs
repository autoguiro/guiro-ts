// Finding and downloading the binary (contracts.md §11.6), checked as §11.5
// asks: a local HTTP server with a fake release (GUIRO_DOWNLOAD_URL), an
// empty PATH, a temporary GUIRO_CACHE_DIR; the sha256 table is replaced
// through the `checksums` option, not through the environment.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { after, before, describe, test } from "node:test";

import { VERSION } from "@autoguiro/guiro";
import { CHECKSUMS, platformKey, proxyFor } from "../dist/internal.js";

const here = dirname(fileURLToPath(import.meta.url));
const runner = join(here, "helpers", "run.mjs");
const cli = join(here, "..", "dist", "cli.cjs");
const fixture = join(resolve(process.env.GUIRO_CONFORMANCE), "fixtures", "sample-app.json");
const realBinary = resolve(process.env.GUIRO_BIN);
const exe = process.platform === "win32" ? ".exe" : "";
const { os, arch } = platformKey();
const key = `${os}-${arch}`;
const assetPath = `/v${VERSION}/guiro-${VERSION}-${key}.gz`;

const binary = readFileSync(realBinary);
const sha = createHash("sha256").update(binary).digest("hex");
const gz = gzipSync(binary, { level: 1 });

const temps = [];
function tempDir(prefix) {
  const d = mkdtempSync(join(tmpdir(), `guiro-js-${prefix}-`));
  temps.push(d);
  return d;
}

/** The fake release: counts requests to the asset; `mode` switches answers. */
const release = { hits: 0, mode: "ok", server: undefined, url: "" };
/** A forward proxy (absolute-form GET); records what went through it. */
const proxy = { seen: [], server: undefined, url: "" };

function childEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^path$/i.test(k) || k.startsWith("GUIRO_") || /_proxy$/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, PATH: "", GUIRO_DOWNLOAD_URL: release.url, ...extra };
}

function run(args, env) {
  return new Promise((done) => {
    const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => {
      const last = out.trim().split(/\r?\n/).pop() ?? "";
      let result;
      try {
        result = JSON.parse(last);
      } catch {
        result = { raw: out };
      }
      done({ code, result, stdout: out, stderr: err });
    });
  });
}

function sdk(mode, env, checksums = { [key]: sha }) {
  return run([runner, JSON.stringify({ mode, fixture, checksums })], childEnv(env));
}

function filesIn(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else out.push(join(d, e.name).slice(dir.length + 1).replace(/\\/g, "/"));
    }
  };
  try {
    walk(dir);
  } catch {
    // no folder
  }
  return out.sort();
}

describe("binary download (§11.6)", () => {
  before(async () => {
    release.server = createServer((req, res) => {
      if (req.url !== assetPath) {
        res.statusCode = 404;
        return res.end("no such file");
      }
      release.hits++;
      if (release.mode === "404") {
        res.statusCode = 404;
        return res.end("gone");
      }
      if (release.mode === "redirect") {
        res.statusCode = 302;
        res.setHeader("Location", `/real${assetPath}`);
        release.mode = "ok";
        return res.end();
      }
      res.setHeader("Content-Type", "application/gzip");
      // Slow enough that two processes overlap.
      setTimeout(() => res.end(gz), 300);
    });
    // /real/... after a redirect
    release.server.prependListener("request", (req) => {
      if (req.url === `/real${assetPath}`) req.url = assetPath;
    });
    await new Promise((r) => release.server.listen(0, "127.0.0.1", r));
    release.url = `http://127.0.0.1:${release.server.address().port}`;

    proxy.server = createServer((req, res) => {
      proxy.seen.push(req.url);
      const target = new URL(req.url);
      const up = request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on("error", () => {
        res.statusCode = 502;
        res.end();
      });
      up.end();
    });
    await new Promise((r) => proxy.server.listen(0, "127.0.0.1", r));
    proxy.url = `http://127.0.0.1:${proxy.server.address().port}`;
  });

  after(async () => {
    await new Promise((r) => release.server.close(r));
    await new Promise((r) => proxy.server.close(r));
    for (const d of temps) rmSync(d, { recursive: true, force: true });
  });

  test("no binary anywhere: downloads, unpacks, runs; messages on stderr; then the cache", async () => {
    const cache = tempDir("cache");
    release.hits = 0;
    const first = await sdk("start", { GUIRO_CACHE_DIR: cache });
    assert.equal(first.result.ok, true, `${first.stdout}\n${first.stderr}`);
    assert.deepEqual(first.result.apps, ["sample-app"], "the downloaded binary served the fixture");
    assert.equal(release.hits, 1);
    const target = join(cache, "guiro", VERSION, `guiro${exe}`);
    const lines = first.stderr.split(/\r?\n/).filter((l) => l.startsWith("guiro:"));
    assert.equal(lines[0], `guiro: binary not found (GUIRO_BIN, PATH, cache) — downloading ${VERSION} for ${key}`);
    assert.equal(lines[1], `guiro: ${release.url}${assetPath}`);
    assert.equal(lines[2], `guiro:   -> ${target}`);
    assert.match(lines[3], /^guiro: \d+\.\d MB, sha256 ok, ready in \d+\.\d s$/);
    assert.deepEqual(filesIn(cache), [`guiro/${VERSION}/guiro${exe}`], "only the binary is left (no lock, no temp file)");
    assert.equal(createHash("sha256").update(readFileSync(target)).digest("hex"), sha);

    const second = await sdk("start", { GUIRO_CACHE_DIR: cache, GUIRO_DOWNLOAD_URL: "http://127.0.0.1:9" });
    assert.equal(second.result.ok, true, second.stderr);
    assert.equal(release.hits, 1, "no network the second time");
    assert.match(second.stderr, new RegExp(`^guiro: using ${target.replace(/[\\.()]/g, "\\$&")} \\(${VERSION}\\)$`, "m"));
  });

  test("wrong sha256: download_failed, nothing in the cache", async () => {
    const cache = tempDir("badsum");
    const r = await sdk("ensure", { GUIRO_CACHE_DIR: cache }, { [key]: "0".repeat(64) });
    assert.equal(r.result.ok, false);
    assert.equal(r.result.code, "download_failed");
    assert.match(r.result.message, /checksum mismatch/);
    assert.match(r.stderr, /^guiro: download failed: checksum mismatch$/m);
    assert.deepEqual(filesIn(cache), []);
  });

  test("HTTP error: download_failed with the status", async () => {
    const cache = tempDir("http404");
    release.mode = "404";
    try {
      const r = await sdk("ensure", { GUIRO_CACHE_DIR: cache });
      assert.equal(r.result.code, "download_failed");
      assert.match(r.result.message, /HTTP 404/);
      assert.deepEqual(filesIn(cache), []);
    } finally {
      release.mode = "ok";
    }
  });

  test("a redirect is followed", async () => {
    const cache = tempDir("redirect");
    release.mode = "redirect";
    const r = await sdk("ensure", { GUIRO_CACHE_DIR: cache });
    assert.equal(r.result.ok, true, r.stderr);
  });

  test("GUIRO_DOWNLOAD=0: binary_not_found with the address and GUIRO_BIN", async () => {
    for (const off of ["0", "false"]) {
      const cache = tempDir("nodl");
      const r = await sdk("ensure", { GUIRO_CACHE_DIR: cache, GUIRO_DOWNLOAD: off });
      assert.equal(r.result.code, "binary_not_found");
      assert.ok(r.result.message.includes(`${release.url}${assetPath}`), r.result.message);
      assert.match(r.result.message, /GUIRO_BIN/);
      assert.deepEqual(filesIn(cache), []);
    }
  });

  test("two processes at once: one download", async () => {
    const cache = tempDir("race");
    release.hits = 0;
    const [a, b] = await Promise.all([sdk("ensure", { GUIRO_CACHE_DIR: cache }), sdk("ensure", { GUIRO_CACHE_DIR: cache })]);
    assert.equal(a.result.ok, true, a.stderr);
    assert.equal(b.result.ok, true, b.stderr);
    assert.equal(a.result.path, b.result.path);
    assert.equal(release.hits, 1);
    assert.deepEqual(filesIn(cache), [`guiro/${VERSION}/guiro${exe}`]);
  });

  test("GUIRO_BIN to a missing file: binary_not_found, no download", async () => {
    release.hits = 0;
    const r = await sdk("ensure", { GUIRO_CACHE_DIR: tempDir("bin"), GUIRO_BIN: join(tmpdir(), "nope", `guiro${exe}`) });
    assert.equal(r.result.code, "binary_not_found");
    assert.match(r.result.message, /GUIRO_BIN points to/);
    assert.equal(release.hits, 0);
  });

  test("PATH: a guiro with our protocol is used; a non-native file named guiro is skipped", async () => {
    const good = tempDir("path-good");
    copyFileSync(realBinary, join(good, `guiro${exe}`));
    release.hits = 0;
    const r = await sdk("ensure", { GUIRO_CACHE_DIR: tempDir("pathcache"), PATH: good });
    assert.equal(r.result.ok, true, r.stderr);
    assert.equal(r.result.path, join(good, `guiro${exe}`));
    assert.match(r.stderr, new RegExp(`^guiro: using .*\\(${VERSION}\\)$`, "m"));
    assert.equal(release.hits, 0);

    const script = tempDir("path-script");
    writeFileSync(join(script, `guiro${exe}`), "#!/bin/sh\necho not guiro\n", { mode: 0o755 });
    const cache = tempDir("pathcache2");
    const s = await sdk("ensure", { GUIRO_CACHE_DIR: cache, PATH: script });
    assert.equal(s.result.ok, true, s.stderr);
    assert.equal(s.result.path, join(cache, "guiro", VERSION, `guiro${exe}`), "skipped the script, downloaded");
  });

  test("HTTP_PROXY is used for the download; NO_PROXY bypasses it", async () => {
    proxy.seen = [];
    const r = await sdk("ensure", { GUIRO_CACHE_DIR: tempDir("proxy"), HTTP_PROXY: proxy.url });
    assert.equal(r.result.ok, true, r.stderr);
    assert.deepEqual(proxy.seen, [`${release.url}${assetPath}`]);

    proxy.seen = [];
    const n = await sdk("ensure", { GUIRO_CACHE_DIR: tempDir("noproxy"), HTTP_PROXY: proxy.url, NO_PROXY: "localhost,127.0.0.1" });
    assert.equal(n.result.ok, true, n.stderr);
    assert.deepEqual(proxy.seen, []);
  });

  test("proxy selection rules", () => {
    const saved = { ...process.env };
    try {
      for (const k of Object.keys(process.env)) if (/_proxy$/i.test(k)) delete process.env[k];
      process.env.HTTPS_PROXY = "proxy.corp:3128";
      process.env.NO_PROXY = ".internal.example, localhost:8080";
      assert.equal(proxyFor(new URL("https://github.com/x"))?.toString(), "http://proxy.corp:3128/");
      assert.equal(proxyFor(new URL("http://github.com/x")), undefined, "HTTPS_PROXY is for https only");
      assert.equal(proxyFor(new URL("https://a.internal.example/x")), undefined);
      assert.equal(proxyFor(new URL("https://internal.example/x")), undefined);
      assert.ok(proxyFor(new URL("https://localhost/x")), "port in NO_PROXY must match");
      assert.equal(proxyFor(new URL("http://localhost:8080/x")), undefined);
      process.env.NO_PROXY = "*";
      assert.equal(proxyFor(new URL("https://github.com/x")), undefined);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  test("npx guiro fetch: the path on stdout; a package without a table refuses to download", async () => {
    const cache = tempDir("cli");
    const target = join(cache, "guiro", VERSION, `guiro${exe}`);
    if (CHECKSUMS[key]) {
      // A release build: the embedded table names the real binary, which the
      // fake release serves, so fetch downloads it.
      const fetched = await run([cli, "fetch"], childEnv({ GUIRO_CACHE_DIR: cache }));
      assert.equal(fetched.code, 0, fetched.stderr);
      assert.equal(fetched.stdout.trim(), target);
      assert.match(fetched.stderr, /sha256 ok/);
    } else {
      const none = await run([cli, "fetch"], childEnv({ GUIRO_CACHE_DIR: cache }));
      assert.equal(none.code, 1);
      assert.match(none.stderr, /binary_not_found: this build of the SDK has no sha256 table/);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(realBinary, target);
    }
    const ok = await run([cli, "fetch"], childEnv({ GUIRO_CACHE_DIR: cache }));
    assert.equal(ok.code, 0, ok.stderr);
    assert.equal(ok.stdout.trim(), target);

    const passthrough = await run([cli, "version", "--format", "json"], childEnv({ GUIRO_CACHE_DIR: cache }));
    assert.equal(passthrough.code, 0, passthrough.stderr);
    assert.equal(JSON.parse(passthrough.stdout).version, VERSION);
  });
});
