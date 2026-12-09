// The package from CommonJS: require() of every public subpath, and a round
// trip to a fixture server through the CJS build.

const assert = require("node:assert/strict");
const { join, resolve } = require("node:path");
const { test } = require("node:test");

const fixture = join(resolve(process.env.HANGUI_CONFORMANCE), "fixtures", "sample-app.json");

test("require('hangui') and its subpaths resolve to the CJS build", () => {
  assert.match(require.resolve("hangui"), /index\.cjs$/);
  const h = require("hangui");
  for (const name of ["start", "connect", "isRunning", "launch", "ensureBinary", "Hangui", "App", "Locator", "HanguiError", "NotRunningError", "ProtocolMismatchError"]) {
    assert.equal(typeof h[name], "function", name);
  }
  assert.equal(typeof require("hangui/global-setup").default, "function");
  assert.equal(typeof require("hangui/global-setup").hanguiGlobalSetup, "function");
  assert.equal(typeof require("hangui/global-teardown").default, "function");
  assert.equal(typeof require("hangui/test").useHangui, "function");
  assert.equal(typeof require("hangui/test").useApp, "function");
  assert.equal(require("hangui/package.json").name, "hangui");
});

test("CJS build talks to a server", async () => {
  const { start, NotFoundError } = require("hangui");
  const h = await start({ port: 0, fixture });
  try {
    assert.equal(await h.locator('*[id="scanButton"]').text(), "Scan");
    await assert.rejects(h.find('button[name="Nope"]'), NotFoundError);
  } finally {
    await h.close();
  }
});
