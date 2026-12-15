// guiro/global-setup and guiro/test: one server for the run handed to
// workers through the environment; per-file fixtures through any runner's
// hooks; screenshot and tree of the application when a test fails.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, test } from "node:test";

import { App, isRunning, start } from "@autoguiro/guiro";
import { guiroGlobalSetup } from "@autoguiro/guiro/global-setup";
import globalTeardown from "@autoguiro/guiro/global-teardown";
import { captureFailure, useApp, useGuiro, withArtifacts } from "@autoguiro/guiro/test";

const fixture = join(resolve(process.env.GUIRO_CONFORMANCE), "fixtures", "sample-app.json");

function fakeHooks() {
  const fns = { beforeAll: [], afterAll: [], beforeEach: [], afterEach: [] };
  const hooks = Object.fromEntries(Object.keys(fns).map((k) => [k, (fn) => fns[k].push(fn)]));
  return { hooks, fns };
}

describe("global setup", () => {
  const saved = { url: process.env.GUIRO_URL, token: process.env.GUIRO_TOKEN };
  after(() => {
    for (const [k, v] of [["GUIRO_URL", saved.url], ["GUIRO_TOKEN", saved.token]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test("starts a server, exports it to workers, teardown stops it", async () => {
    const teardown = await guiroGlobalSetup({ port: 0, fixture });
    const url = process.env.GUIRO_URL;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(process.env.GUIRO_TOKEN);

    // A worker: useGuiro() connects to it and does not stop it.
    const { hooks, fns } = fakeHooks();
    const h = useGuiro({ hooks });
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

describe("useGuiro without global setup", () => {
  test("own server, stopped in teardown; no hooks — call setup/teardown yourself", async () => {
    const saved = process.env.GUIRO_URL;
    delete process.env.GUIRO_URL;
    try {
      const h = useGuiro({ port: 0, fixture, hooks: {} });
      const client = await h.setup();
      assert.equal(await h.setup(), client, "setup is idempotent");
      assert.equal(client.ownsServer, true);
      await h.teardown();
      assert.equal(await isRunning(client.url), false);
    } finally {
      if (saved !== undefined) process.env.GUIRO_URL = saved;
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
  const dir = mkdtempSync(join(tmpdir(), "guiro-js-report-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test("captureFailure writes the screenshot and the text tree", async () => {
    const h = await start({ port: 0, fixture });
    try {
      const app = new App(h, { pid: 4242, app: { role: "application", name: "sample-app" }, sources: ["a11y"], log: "" });
      const written = await captureFailure(app, "my test / case 1", dir);
      assert.deepEqual(written.map((p) => p.slice(dir.length + 1)), ["my_test_case_1.png", "my_test_case_1.tree.txt"]);
      assert.equal(readFileSync(written[0]).subarray(1, 4).toString(), "PNG");
      assert.match(readFileSync(written[1], "utf8"), /^application "sample-app".*\n {2}window "Sample Application"/);

      const failing = withArtifacts(app, "wrapped", async () => {
        await h.locator('button[name="Nope"]').invoke({ timeout: 0 });
      });
      process.env.GUIRO_REPORT_DIR = dir;
      try {
        await assert.rejects(failing(), (e) => e.code === "not_found", "the test's error is rethrown");
      } finally {
        delete process.env.GUIRO_REPORT_DIR;
      }
      assert.ok(existsSync(join(dir, "wrapped.png")));
      assert.ok(existsSync(join(dir, "wrapped.tree.txt")));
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
