// The guiro conformance suite (contracts.md §11.5), run by the rules of its
// README.md against `guiro serve --port 0 --fixture …`, started through the
// SDK's own start(). Requests go through the SDK's transport (rawRequest).

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";

import { start } from "@autoguiro/guiro";
import { rawRequest } from "../dist/internal.js";

const suiteDir = resolve(process.env.GUIRO_CONFORMANCE);
const suite = JSON.parse(readFileSync(join(suiteDir, "cases.json"), "utf8"));
const fixture = join(suiteDir, suite.fixture);

/** The README's matching rule for `json`. Returns undefined or a reason. */
function mismatch(expected, actual, path = "$") {
  if (expected === "$any") return actual === undefined ? `${path}: missing` : undefined;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return `${path}: expected an array, got ${JSON.stringify(actual)}`;
    if (expected.length !== actual.length) return `${path}: expected ${expected.length} items, got ${actual.length}`;
    for (let i = 0; i < expected.length; i++) {
      const m = mismatch(expected[i], actual[i], `${path}[${i}]`);
      if (m) return m;
    }
    return undefined;
  }
  if (expected !== null && typeof expected === "object") {
    if (actual === null || typeof actual !== "object" || Array.isArray(actual)) {
      return `${path}: expected an object, got ${JSON.stringify(actual)}`;
    }
    for (const [k, v] of Object.entries(expected)) {
      if (v === "$absent") {
        if (k in actual) return `${path}.${k}: must be absent, got ${JSON.stringify(actual[k])}`;
        continue;
      }
      if (!(k in actual)) return `${path}.${k}: missing`;
      const m = mismatch(v, actual[k], `${path}.${k}`);
      if (m) return m;
    }
    return undefined;
  }
  return expected === actual ? undefined : `${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
}

/** Whether the server has what a case's `needs` names (the suite's README). */
function hasNeed(need) {
  if (need !== "video_encoder") return false;
  const d = (process.env.GUIRO_DOWNLOAD ?? "").toLowerCase();
  if (d !== "0" && d !== "false") return true; // the server downloads Cisco's OpenH264 at the first recording
  const out = spawnSync(process.env.GUIRO_BIN, ["doctor", "--format", "json"], { encoding: "utf8", windowsHide: true });
  try {
    return JSON.parse(out.stdout).checks.some((c) => c.name === "video_encoder" && c.status === "ok");
  } catch {
    return false;
  }
}

/** `prefix_hex`: two hex digits per byte, `??` is any byte. */
function prefixMismatch(pattern, body) {
  const want = pattern.match(/../g) ?? [];
  if (body.length < want.length) return `the body has ${body.length} bytes, the prefix ${want.length}`;
  for (const [i, w] of want.entries()) {
    if (w !== "??" && body[i] !== parseInt(w, 16)) return `byte ${i} is ${body[i].toString(16)}, expected ${w}`;
  }
  return undefined;
}

/** `headers`: present and equal to a string (`"$any"`: any), or a number >= `min`. */
function headerMismatch(expected, headers) {
  for (const [name, rule] of Object.entries(expected)) {
    const value = headers[name.toLowerCase()];
    if (value === undefined) return `${name}: missing`;
    if (rule !== null && typeof rule === "object") {
      if (!(Number(value) >= rule.min)) return `${name}: ${value} is not a number >= ${rule.min}`;
    } else if (rule !== "$any" && value !== rule) {
      return `${name}: expected ${JSON.stringify(rule)}, got ${JSON.stringify(value)}`;
    }
  }
  return undefined;
}

describe("conformance", () => {
  let client;
  let base;
  let port;
  let token;

  const send = async (req) => {
    const headers = { Host: `127.0.0.1:${port}` };
    if (req.auth !== false) headers.Authorization = `Bearer ${req.token ?? token}`;
    let body;
    if (req.raw_body !== undefined) {
      body = req.raw_body;
      headers["Content-Type"] = "application/json";
    } else if (req.body !== undefined) {
      body = JSON.stringify(req.body);
      headers["Content-Type"] = "application/json";
    }
    for (const [k, v] of Object.entries(req.headers ?? {})) {
      for (const existing of Object.keys(headers)) {
        if (existing.toLowerCase() === k.toLowerCase()) delete headers[existing];
      }
      headers[k] = String(v).replaceAll("{port}", String(port));
    }
    return rawRequest(base, { method: req.method, path: req.path, headers, body, timeoutMs: 60_000 });
  };

  before(async () => {
    client = await start({ port: 0, fixture });
    base = client.url;
    port = Number(new URL(base).port);
    token = client._token();
    assert.ok(token, "the SDK read the token from the state file");
    const health = await client.health();
    assert.equal(health.protocol, suite.protocol, "binary and suite are from the same version");
  });

  after(async () => {
    if (!client) return;
    // Finishing: shutdown answers 200, the server exits, the state file is gone.
    const stateFile = join(
      process.platform === "win32"
        ? join(process.env.LOCALAPPDATA, "guiro", "run")
        : process.env.XDG_RUNTIME_DIR
          ? join(process.env.XDG_RUNTIME_DIR, "guiro")
          : join(process.env.TMPDIR ?? "/tmp", `guiro-${process.getuid()}`),
      `serve-${port}.json`,
    );
    assert.ok(existsSync(stateFile), `state file ${stateFile} exists while the server runs`);
    const pid = client.pid;
    await client.close();
    let alive = true;
    for (let i = 0; i < 100 && alive; i++) {
      try {
        process.kill(pid, 0);
        await new Promise((r) => setTimeout(r, 100));
      } catch {
        alive = false;
      }
    }
    assert.equal(alive, false, "the server exited within 10 s of shutdown");
    assert.equal(existsSync(stateFile), false, "the state file is gone");
  });

  for (const c of suite.cases) {
    test(c.name, async (t) => {
      for (const need of c.needs ?? []) {
        if (!hasNeed(need)) return t.skip(`the server has no ${need}`);
      }
      const reset = await send({ method: "POST", path: "/v1/fixture/reset" });
      assert.equal(reset.status, 200, "fixture/reset");
      for (const [i, step] of c.steps.entries()) {
        const res = await send(step.request);
        const where = `step ${i + 1} ${step.request.method} ${step.request.path}`;
        const exp = step.expect;
        const text = res.body.toString("utf8");
        if (exp.status !== undefined) assert.equal(res.status, exp.status, `${where}: status (body ${text.slice(0, 300)})`);
        if (exp.content_type !== undefined) {
          assert.ok(String(res.headers["content-type"]).startsWith(exp.content_type), `${where}: content-type ${res.headers["content-type"]}`);
        }
        if (exp.prefix_hex !== undefined) {
          const m = prefixMismatch(exp.prefix_hex, res.body);
          assert.equal(m, undefined, `${where}: ${m}`);
        }
        if (exp.headers !== undefined) {
          const m = headerMismatch(exp.headers, res.headers);
          assert.equal(m, undefined, `${where}: ${m}`);
        }
        if (exp.json !== undefined) {
          const m = mismatch(exp.json, JSON.parse(text));
          assert.equal(m, undefined, `${where}: ${m}\n${text.slice(0, 500)}`);
        }
        if (exp.png !== undefined) {
          const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
          assert.ok(res.body.subarray(0, 8).equals(sig), `${where}: PNG signature`);
          const size = { width: res.body.readUInt32BE(16), height: res.body.readUInt32BE(20) };
          const m = mismatch(exp.png, size);
          assert.equal(m, undefined, `${where}: ${m}`);
        }
      }
    });
  }

  for (const p of suite.processes ?? []) {
    test(`process: ${p.name}`, async () => {
      const args = p.args.map((a) => a.replaceAll("{port}", String(port)).replaceAll("{fixture}", fixture));
      const { code, stderr } = await new Promise((done, fail) => {
        const child = spawn(process.env.GUIRO_BIN, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
        let err = "";
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (d) => (err += d));
        const timer = setTimeout(() => {
          child.kill();
          fail(new Error(`${args.join(" ")}: no exit in 10 s`));
        }, 10_000);
        child.on("exit", (c) => {
          clearTimeout(timer);
          done({ code: c, stderr: err });
        });
      });
      if (p.expect.exit !== undefined) assert.equal(code, p.expect.exit, `exit code; stderr: ${stderr}`);
      if (p.expect.stderr_json !== undefined) {
        const last = stderr.split(/\r?\n/).filter((l) => l.trim()).pop() ?? "";
        const m = mismatch(p.expect.stderr_json, JSON.parse(last));
        assert.equal(m, undefined, `stderr: ${m}\n${last}`);
      }
    });
  }
});
