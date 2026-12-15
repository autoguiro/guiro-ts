// Recording, screenshots with marks, and video in the runner helpers
// (contracts.md §10.3 record/*, §11.3; batch 28). The recording tests need
// guiro 0.3.0 or newer and the OpenH264 codec: it is downloaded at the first
// recording unless GUIRO_DOWNLOAD is 0 or false, then it must be in the cache.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";

import { App, Guiro, start, UnsupportedError } from "@autoguiro/guiro";
import { recordTest, useApp, videoMode, withArtifacts } from "@autoguiro/guiro/test";

const fixture = join(resolve(process.env.GUIRO_CONFORMANCE), "fixtures", "sample-app.json");
const info = { pid: 4242, app: { role: "application", name: "sample-app" }, sources: ["a11y"], log: "" };

function encoderAvailable() {
  const d = (process.env.GUIRO_DOWNLOAD ?? "").toLowerCase();
  if (d !== "0" && d !== "false") return true;
  const out = spawnSync(process.env.GUIRO_BIN, ["doctor", "--format", "json"], { encoding: "utf8" });
  try {
    return JSON.parse(out.stdout).checks.some((c) => c.name === "video_encoder" && c.status === "ok");
  } catch {
    return false;
  }
}

const isMp4 = (buf) => buf.length > 8 && buf.subarray(4, 8).toString("latin1") === "ftyp";
const files = (dir) => readdirSync(dir).sort();

describe("recording", () => {
  let client;
  let app;
  let skip;
  const dir = mkdtempSync(join(tmpdir(), "guiro-js-video-"));
  before(async () => {
    client = await start({ port: 0, fixture });
    app = new App(client, info);
    if (!client.supports("record")) skip = `guiro ${client.version} lists no \`record\` in health.features`;
    else if (!encoderAvailable()) skip = "no video_encoder in the guiro cache and downloads are off";
  });
  after(async () => {
    await client?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("stop() writes the MP4 and says what was recorded", async (t) => {
    if (skip) return t.skip(skip);
    const rec = await app.startRecording({ fps: 10 });
    assert.match(rec.id, /^r\d+$/);
    assert.deepEqual([rec.width, rec.height, rec.fps], [800, 600, 10]);
    await app.locator('button[name="Scan"]').invoke();
    const path = await rec.stop(join(dir, "deep", "scan.mp4"));
    assert.equal(path, join(dir, "deep", "scan.mp4"));
    assert.ok(isMp4(readFileSync(path)));
    assert.ok(rec.frames >= 1 && rec.truncated === false && typeof rec.durationMs === "number");
    assert.equal(await rec.stop(), path, "stop() again returns the path: it can sit in a finally");
    await assert.rejects(rec.stopBytes(), (e) => e.code === "usage");
  });

  test("one at a time; asyncDispose frees the slot; a locator and a selector are targets", async (t) => {
    if (skip) return t.skip(skip);
    const first = await client.startRecording('button[name="Scan"]', { maxSeconds: 30, marks: false });
    assert.deepEqual([first.width, first.height], [80, 24]);
    await assert.rejects(client.locator('button[name="Reports"]').startRecording(), (e) => e.code === "usage");
    await first[Symbol.asyncDispose](); // what `await using` runs
    const second = await app.locator('button[name="Scan"]').startRecording({ path: join(dir, "kept.mp4") });
    await second[Symbol.asyncDispose](); // the file is kept: a path was given at the start
    assert.ok(isMp4(readFileSync(join(dir, "kept.mp4"))));
    const third = await app.startRecording();
    assert.ok(isMp4(await third.stopBytes()));
  });

  test("maxSeconds ends the recording by itself", async (t) => {
    if (skip) return t.skip(skip);
    const rec = await app.startRecording({ maxSeconds: 0.3 });
    await new Promise((r) => setTimeout(r, 900));
    await rec.stop(join(dir, "short.mp4"));
    assert.equal(rec.truncated, true);
  });

  test("a screenshot with marks differs from one without", async (t) => {
    if (!client.supports("marks")) return t.skip("no `marks` in health.features");
    await app.locator('button[name="Scan"]').invoke();
    const plain = await app.screenshot();
    const marked = await app.screenshot({ marks: true });
    assert.equal(marked.subarray(1, 4).toString(), "PNG");
    assert.notDeepEqual(plain, marked, "the mark of the click is missing");
    assert.equal((await app.locator('button[name="Scan"]').screenshot({ marks: true })).subarray(1, 4).toString(), "PNG");
  });
});

describe("a server older than guiro 0.3.0", () => {
  test("says unsupported, with the fix, before any request", async () => {
    // Nobody listens on this address: a request would be not_running.
    const old = new Guiro("http://127.0.0.1:1", undefined, { name: "guiro", version: "0.2.2", protocol: 1, pid: 0, fixture: false }, 1000, undefined);
    assert.deepEqual([...old.features], []);
    for (const call of [() => old.startRecording(), () => old.startRecording("button"), () => old.screenshot({ screen: true }, { marks: true })]) {
      await assert.rejects(call(), (e) => {
        assert.ok(e instanceof UnsupportedError);
        assert.match(e.fix, /install guiro >= 0\.3\.0/);
        assert.match(e.message, /0\.2\.2/);
        return true;
      });
    }
  });
});

describe("video in the runner helpers", () => {
  let client;
  let app;
  let skip;
  const dir = mkdtempSync(join(tmpdir(), "guiro-js-runner-video-"));
  before(async () => {
    client = await start({ port: 0, fixture });
    app = new App(client, info);
    if (!client.supports("record")) skip = `guiro ${client.version} lists no \`record\` in health.features`;
    else if (!encoderAvailable()) skip = "no video_encoder in the guiro cache and downloads are off";
  });
  after(async () => {
    await client?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const fresh = () => {
    const d = mkdtempSync(join(dir, "r-"));
    return d;
  };
  const fail = async () => {
    await client.locator('button[name="Nope"]').invoke({ timeout: 0 });
  };
  const pass = async () => {
    await app.locator('button[name="Scan"]').invoke();
  };

  test("videoMode: option, then GUIRO_VIDEO, then off; a wrong value is a usage error", () => {
    const saved = process.env.GUIRO_VIDEO;
    try {
      delete process.env.GUIRO_VIDEO;
      assert.equal(videoMode(), "off");
      process.env.GUIRO_VIDEO = " Retain-On-Failure ";
      assert.equal(videoMode(), "retain-on-failure");
      assert.equal(videoMode("on"), "on");
      assert.throws(() => videoMode("sometimes"), (e) => e.code === "usage" && /off, on, retain-on-failure/.test(e.message));
    } finally {
      if (saved === undefined) delete process.env.GUIRO_VIDEO;
      else process.env.GUIRO_VIDEO = saved;
    }
  });

  test("off leaves nothing", async () => {
    const d = fresh();
    assert.equal(await recordTest(app, "t", { video: "off", reportDir: d }), undefined);
    assert.deepEqual(files(d), []);
  });

  test("retain-on-failure: a passing test leaves nothing, a failed one video, screenshot and tree", async (t) => {
    if (skip) return t.skip(skip);
    const d = fresh();
    await withArtifacts(app, "passes", pass, { video: "retain-on-failure", reportDir: d })();
    assert.deepEqual(files(d), []);
    await assert.rejects(withArtifacts(app, "fails", fail, { video: "retain-on-failure", reportDir: d })(), (e) => e.code === "not_found");
    assert.deepEqual(files(d), ["fails.mp4", "fails.png", "fails.tree.txt"]);
    assert.ok(isMp4(readFileSync(join(d, "fails.mp4"))));
    assert.match(readFileSync(join(d, "fails.tree.txt"), "utf8"), /^application "sample-app"/);
    // the slot is free again after a passing test
    const rec = await app.startRecording();
    await rec.stopBytes();
  });

  test("on keeps the video of a passing test", async (t) => {
    if (skip) return t.skip(skip);
    const d = fresh();
    await withArtifacts(app, "passes", pass, { video: "on", reportDir: d })();
    assert.deepEqual(files(d), ["passes.mp4"]);
  });

  test("Vitest-style hooks: beforeEach starts, afterEach keeps by the test's state", async (t) => {
    if (skip) return t.skip(skip);
    const d = fresh();
    const fns = { beforeAll: [], afterAll: [], beforeEach: [], afterEach: [] };
    const hooks = Object.fromEntries(Object.keys(fns).map((k) => [k, (fn) => fns[k].push(fn)]));
    const f = useApp("x", { port: 0, fixture, hooks, video: "retain-on-failure", reportDir: d });
    f.adopt(app);
    assert.equal(fns.afterEach[0].length, 0, "arity 0: Jest would wait for `done` otherwise");
    const run = async (name, state) => {
      const registered = [];
      await fns.beforeEach[0]({ onTestFailed: (fn) => registered.push(fn), task: { name } });
      await pass();
      await fns.afterEach[0]({ task: { result: { state } } });
      for (const fn of registered) if (state === "fail") await fn();
    };
    await run("good one", "pass");
    assert.deepEqual(files(d), []);
    await run("bad one", "fail");
    assert.deepEqual(files(d), ["bad_one.mp4", "bad_one.png", "bad_one.tree.txt"]);
  });

  test("a recording that cannot start is a message, not a failed test", async () => {
    const d = fresh();
    const old = new Guiro("http://127.0.0.1:1", undefined, { name: "guiro", version: "0.2.2", protocol: 1, pid: 0, fixture: false }, 1000, undefined);
    const oldApp = new App(old, info);
    const written = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = (s) => (written.push(String(s)), true);
    try {
      assert.equal(await recordTest(oldApp, "t", { video: "on", reportDir: d }), undefined);
    } finally {
      process.stderr.write = write;
    }
    assert.match(written.join(""), /no video of "t": .*install guiro >= 0\.3\.0/s);
    assert.ok(!existsSync(join(d, "t.mp4")));
  });
});
