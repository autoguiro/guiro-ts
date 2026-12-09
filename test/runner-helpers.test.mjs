// hangui/global-setup and hangui/test: one server for the run handed to
// workers through the environment; per-file fixtures through any runner's
// hooks; screenshot and tree of the application when a test fails.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, test } from "node:test";

import { App, isRunning, start } from "hangui";
import { hanguiGlobalSetup } from "hangui/global-setup";
import globalTeardown from "hangui/global-teardown";
import { captureFailure, useApp, useHangui, withArtifacts } from "hangui/test";

const fixture = join(resolve(process.env.HANGUI_CONFORMANCE), "fixtures", "sample-app.json");

function fakeHooks() {
  const fns = { beforeAll: [], afterAll: [], beforeEach: [], afterEach: [] };
  const hooks = Object.fromEntries(Object.keys(fns).map((k) => [k, (fn) => fns[k].push(fn)]));
  return { hooks, fns };
}

describe("global setup", () => {
  const saved = { url: process.env.HANGUI_URL, token: process.env.HANGUI_TOKEN };
  after(() => {
    for (const [k, v] of [["HANGUI_URL", saved.url], ["HANGUI_TOKEN", saved.token]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test("starts a server, exports it to workers, teardown stops it", async () => {
    const teardown = await hanguiGlobalSetup({ port: 0, fixture });
    const url = process.env.HANGUI_URL;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(process.env.HANGUI_TOKEN);

    // A worker: useHangui() connects to it and does not stop it.
    const { hooks, fns } = fakeHooks();
    const h = useHangui({ hooks });
    assert.equal(fns.beforeAll.length, 1);
    assert.equal(fns.afterAll.length, 1);
    assert.throws(() => h.client, /not set up yet/);
    const lazy = h.locator('*[id="scanButton"]');
    await fns.beforeAll[0]();
    assert.equal(h.client.url, url);
    assert.equal(h.client.ownsServer, false);
    assert.equal(await lazy.text(), "Scan", "a locator taken before setup works after it");
    await fns.afterAll[0]();
    assert.equal(await isRunning(url), true, "a worker leaves the run's server alone");

    assert.equal(typeof teardown, "function");
    await teardown();
    assert.equal(await isRunning(url), false);
    await globalTeardown(); // twice is fine
  });
});

describe("useHangui without global setup", () => {
  test("own server, stopped in teardown; no hooks — call setup/teardown yourself", async () => {
    const saved = process.env.HANGUI_URL;
    delete process.env.HANGUI_URL;
    try {
      const h = useHangui({ port: 0, fixture, hooks: {} });
      const client = await h.setup();
      assert.equal(await h.setup(), client, "setup is idempotent");
      assert.equal(client.ownsServer, true);
      await h.teardown();
      assert.equal(await isRunning(client.url), false);
    } finally {
      if (saved !== undefined) process.env.HANGUI_URL = saved;
    }
  });

  test("useApp registers its hooks, and a failed launch is reported", async () => {
    const { hooks, fns } = fakeHooks();
    useApp("/bin/true", { port: 0, fixture, hooks });
    assert.equal(fns.beforeAll.length, 1);
    assert.equal(fns.afterAll.length, 1);
    assert.equal(fns.beforeEach.length, 1);
    assert.equal(fns.beforeEach[0].length, 0, "arity 0: Jest would wait for `done` otherwise");
    await assert.rejects(fns.beforeAll[0](), (e) => e.code === "unsupported");
    await fns.afterAll[0]();
  });
});

describe("failure artifacts", () => {
  const dir = mkdtempSync(join(tmpdir(), "hangui-js-report-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("captureFailure writes the screenshot and the text tree", async () => {
    const h = await start({ port: 0, fixture });
    try {
      const app = new App(h, { pid: 4242, app: { role: "application", name: "sample-app" }, sources: ["a11y"], log: "" });
      const written = await captureFailure(app, "my test / case 1", dir);
      assert.deepEqual(written.map((p) => p.slice(dir.length + 1)), ["my_test_case_1.png", "my_test_case_1.txt"]);
      assert.equal(readFileSync(written[0]).subarray(1, 4).toString(), "PNG");
      assert.match(readFileSync(written[1], "utf8"), /^application "sample-app".*\n {2}window "Sample Application"/);

      const failing = withArtifacts(app, "wrapped", async () => {
        await h.locator('button[name="Nope"]').invoke({ timeout: 0 });
      });
      process.env.HANGUI_REPORT_DIR = dir;
      try {
        await assert.rejects(failing(), (e) => e.code === "not_found", "the test's error is rethrown");
      } finally {
        delete process.env.HANGUI_REPORT_DIR;
      }
      assert.ok(existsSync(join(dir, "wrapped.png")));
      assert.ok(existsSync(join(dir, "wrapped.txt")));
    } finally {
      await h.close();
    }
  });

  test("Vitest-style context: onTestFailed gets a capture registered", async () => {
    const { hooks, fns } = fakeHooks();
    useApp("x", { port: 0, fixture, hooks });
    const registered = [];
    fns.beforeEach[0]({ onTestFailed: (fn) => registered.push(fn), task: { name: "t" } });
    assert.equal(registered.length, 1);
    assert.deepEqual(await registered[0](), [], "no app launched: nothing to capture, no throw");
  });
});
