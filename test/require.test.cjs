// The package from CommonJS: require() of every public subpath, and a round
// trip to a fixture server through the CJS build.

const assert = require("node:assert/strict");
const { join, resolve } = require("node:path");
const { test } = require("node:test");

const fixture = join(resolve(process.env.GUIRO_CONFORMANCE), "fixtures", "sample-app.json");

test("require('guiro') and its subpaths resolve to the CJS build", () => {
  assert.match(require.resolve("guiro"), /index\.cjs$/);
  const h = require("guiro");
  for (const name of ["start", "connect", "isRunning", "launch", "ensureBinary", "Guiro", "App", "Locator", "GuiroError", "NotRunningError", "ProtocolMismatchError"]) {
    assert.equal(typeof h[name], "function", name);
  }
  assert.equal(typeof require("guiro/global-setup").default, "function");
  assert.equal(typeof require("guiro/global-setup").guiroGlobalSetup, "function");
  assert.equal(typeof require("guiro/global-teardown").default, "function");
  assert.equal(typeof require("guiro/test").useGuiro, "function");
  assert.equal(typeof require("guiro/test").useApp, "function");
  assert.equal(require("guiro/package.json").name, "guiro");
});

test("CJS build talks to a server", async () => {
  const { start, NotFoundError } = require("guiro");
  const h = await start({ port: 0, fixture });
  try {
    assert.equal(await h.locator('*[id="scanButton"]').text(), "Scan");
    await assert.rejects(h.find('button[name="Nope"]'), NotFoundError);
  } finally {
    await h.close();
  }
});
