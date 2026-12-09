// The SDK surface (contracts.md §11.2–§11.4) against a fixture server.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";

import {
  AmbiguousError,
  App,
  connect,
  DisabledError,
  HanguiError,
  isRunning,
  launch,
  NotFoundError,
  NotRunningError,
  PortInUseError,
  PROTOCOL,
  ProtocolMismatchError,
  start,
  TimeoutError,
  UnsupportedError,
  UsageError,
  VERSION,
} from "hangui";
import { errorFromBody } from "../dist/internal.js";

const suiteDir = resolve(process.env.HANGUI_CONFORMANCE);
const fixture = join(suiteDir, "fixtures", "sample-app.json");

function pngSize(buf) {
  assert.equal(buf.subarray(1, 4).toString("latin1"), "PNG");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/** A port nobody listens on. */
async function freePort() {
  const srv = createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

describe("client on a fixture server", () => {
  let h;
  before(async () => {
    h = await start({ port: 0, fixture, timeout: 300 });
  });
  after(async () => {
    await h?.close();
  });

  test("start: own server, health facts", async () => {
    assert.equal(h.ownsServer, true);
    assert.equal(h.fixture, true);
    assert.equal(h.protocol, PROTOCOL);
    assert.equal(h.version, VERSION);
    assert.match(h.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(h.logPath && existsSync(h.logPath), "server stderr goes to a log file");
    assert.equal(await isRunning(h.url), true);
    assert.equal(await isRunning({ url: h.url }), true);
  });

  test("apps, doctor", async () => {
    const apps = await h.apps();
    assert.equal(apps.length, 1);
    assert.equal(apps[0].name, "sample-app");
    assert.deepEqual(apps[0].sources, ["a11y"]);
    const checks = await h.doctor("sample-app");
    assert.equal(checks[0].name, "fixture");
    assert.equal(checks[0].status, "ok");
  });

  test("tree as nodes and as text", async () => {
    const node = await h.tree({ selector: "tab_list", depth: 1 });
    assert.equal(node.role, "tab_list");
    assert.equal(node.children.length, 3);
    const text = await h.tree({ selector: "tab_list", format: "text" });
    assert.match(text, /^tab_list #tabs\n {2}tab "General" \[focused,selected\]/);
  });

  test("find, inspect, selectorFor", async () => {
    const nodes = await h.find('button[name~="scan"]');
    assert.deepEqual(nodes.map((n) => n.name), ["Scan", "Scan now"]);
    const scan = await h.inspect('*[id="scanButton"]');
    assert.equal(scan.description, "Start a full scan");
    const focused = await h.inspect({ focused: true });
    assert.equal(focused.role, "application");
    const sel = await h.selectorFor('button[name="Scan"]');
    assert.equal(sel.selector, 'application[name="sample-app"] >> *[id="scanButton"]');
    assert.equal(sel.unique, true);
    assert.equal(sel.alternatives.length, 2);
  });

  test("locator actions, state and text", async () => {
    await h.resetFixture();
    const check = h.locator('*[id="proxyCheck"]');
    assert.equal(await check.exists(), true);
    const res = await check.toggle();
    assert.equal(res.ok, true);
    assert.equal(res.via, "semantic");
    assert.ok(res.target.states.includes("checked"));
    const waited = await check.wait({ state: "checked", timeout: 1000 });
    assert.equal(waited.name, "Enable proxy");

    const host = h.locator('*[id="hostInput"]');
    await host.setValue("example.org");
    const typed = await host.type(":8080");
    assert.equal(typed.via, "input");
    assert.equal(await host.text(), "example.org:8080");

    const invoked = await h.locator('button[name="Scan"]').invoke();
    assert.equal(invoked.action, "invoke");
    await h.resetFixture();
    assert.ok(!(await check.inspect()).states.includes("checked"), "reset brings the tree back");
  });

  test("locator chaining, count, all, waitGone", async () => {
    const group = h.locator('group[name="Scan settings"]');
    const buttons = group.locator("button");
    assert.equal(buttons.selector, 'group[name="Scan settings"] >> button');
    assert.equal(await buttons.count(), 3);
    assert.equal((await buttons.all()).length, 3);
    const nope = h.locator('button[name="Nope"]');
    assert.equal(await nope.count(), 0);
    assert.deepEqual(await nope.all(), []);
    assert.equal(await nope.exists(), false);
    await h.locator("dialog").waitGone();
    assert.equal(String(nope), 'Locator(button[name="Nope"])');
  });

  test("screenshot of an element, an application, to a file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hangui-js-shot-"));
    try {
      const path = join(dir, "scan.png");
      const png = await h.locator('button[name="Scan"]').screenshot({ path });
      assert.deepEqual(pngSize(png), { width: 80, height: 24 });
      assert.deepEqual(readFileSync(path), png);
      assert.deepEqual(pngSize(await h.screenshot({ app: "sample-app" })), { width: 800, height: 600 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("App: locator, tree and screenshot scoped by pid", async () => {
    const app = new App(h, { pid: 4242, app: { role: "application", name: "sample-app", pid: 4242 }, sources: ["a11y"], log: "" });
    assert.equal(app.name, "sample-app");
    assert.equal(app.selector, 'application[pid="4242"]');
    assert.equal(await app.locator('*[id="scanButton"]').text(), "Scan");
    const tree = await app.tree({ depth: 1 });
    assert.equal(tree.role, "application");
    assert.match(await app.tree({ format: "text", depth: 1 }), /^application "sample-app"/);
    assert.deepEqual(pngSize(await app.screenshot()), { width: 800, height: 600 });
  });

  test("errors: types, fields, readable text", async () => {
    await assert.rejects(h.find('button[name="Nope"]'), (e) => e instanceof NotFoundError && e.code === "not_found" && e.status === 404);
    const amb = await h.inspect("button", { timeout: 0 }).catch((e) => e);
    assert.ok(amb instanceof AmbiguousError);
    assert.ok(amb instanceof HanguiError);
    assert.equal(amb.candidates.length, 3);
    assert.match(amb.message, /^ambiguous: /);
    assert.match(amb.message, /candidates:\n {2}- application "sample-app" > window/);

    const to = await h.locator("button").inspect({ timeout: 300 }).catch((e) => e);
    assert.ok(to instanceof TimeoutError);
    assert.ok(to.cause instanceof AmbiguousError, "the cause is the last error, typed");
    assert.match(to.message, /cause: ambiguous/);

    const dis = await h.locator('button[name="Reports"]').invoke({ timeout: 0 }).catch((e) => e);
    assert.ok(dis instanceof DisabledError);
    assert.ok(dis.fix, "disabled carries a fix");
    assert.match(dis.message, /\nfix: /);

    await assert.rejects(h.locator('button[name="Scan"]').expand(), UnsupportedError);
    await assert.rejects(h.press("enter"), UnsupportedError);
    await assert.rejects(h.find("button[name=Scan]"), UsageError);
    await assert.rejects(h.launch("/bin/true"), UnsupportedError);
  });

  test("errors: an unknown code is the base type with that code", () => {
    const e = errorFromBody({ error: "brand_new", message: "from a newer server", fix: "upgrade" }, 418);
    assert.equal(e.constructor, HanguiError);
    assert.equal(e.code, "brand_new");
    assert.equal(e.detail, "from a newer server");
    assert.equal(e.message, "brand_new: from a newer server\nfix: upgrade");
  });

  test("connect: to a running server, token from the state file", async () => {
    const port = Number(new URL(h.url).port);
    const saved = process.env.HANGUI_TOKEN;
    delete process.env.HANGUI_TOKEN;
    try {
      const c = await connect({ port });
      assert.equal(c.ownsServer, false);
      assert.equal((await c.apps())[0].name, "sample-app");
      await c.close();
      assert.equal(await isRunning({ port }), true, "close() of a connected client leaves the server");
    } finally {
      if (saved !== undefined) process.env.HANGUI_TOKEN = saved;
    }
  });

  test("start on the port of a running hangui connects and does not own it", async () => {
    const port = Number(new URL(h.url).port);
    const c = await start({ port });
    assert.equal(c.ownsServer, false);
    await c.close();
    assert.equal(await isRunning({ port }), true);
  });

  test("HANGUI_URL and HANGUI_TOKEN are read from the environment", async () => {
    const saved = { url: process.env.HANGUI_URL, token: process.env.HANGUI_TOKEN };
    process.env.HANGUI_URL = h.url;
    process.env.HANGUI_TOKEN = h._token();
    try {
      const c = await connect();
      assert.equal(c.url, h.url);
      assert.equal((await c.apps()).length, 1);
    } finally {
      for (const [k, v] of [["HANGUI_URL", saved.url], ["HANGUI_TOKEN", saved.token]]) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("lifecycle", () => {
  test("isRunning is false and connect is not_running where nobody listens", async () => {
    const port = await freePort();
    assert.equal(await isRunning({ port }), false);
    const e = await connect({ port }).catch((err) => err);
    assert.ok(e instanceof NotRunningError);
    assert.equal(e.code, "not_running");
    assert.match(e.message, /fix: .*hangui serve.*start\(\)/);
  });

  test("isRunning is false for a server that is not hangui", async () => {
    const srv = createServer((_req, res) => res.end('{"name":"other"}'));
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      assert.equal(await isRunning({ port: srv.address().port }), false);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  test("connect to a hangui with another protocol is protocol_mismatch", async () => {
    const srv = createServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ name: "hangui", version: "9.0.0", protocol: PROTOCOL + 1, pid: 1, fixture: false }));
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const e = await connect({ port: srv.address().port }).catch((err) => err);
      assert.ok(e instanceof ProtocolMismatchError);
      assert.match(e.message, /protocol 2/);
      assert.match(e.fix, /hangui@9\.0\.0/);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  test("start on a port taken by another program is port_in_use", async () => {
    const srv = createServer((_req, res) => res.end("not hangui"));
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const e = await start({ port: srv.address().port, fixture }).catch((err) => err);
      assert.ok(e instanceof PortInUseError, String(e));
      assert.ok(e.fix);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  test("close stops an own server, twice is fine; Symbol.asyncDispose closes it", async () => {
    const c = await start({ port: 0, fixture });
    await c.close();
    await c.close();
    assert.equal(await isRunning(c.url), false);
    const d = await start({ port: 0, fixture });
    assert.equal(typeof Symbol.asyncDispose, "symbol");
    await d[Symbol.asyncDispose]();
    assert.equal(await isRunning(d.url), false);
  });

  test("await using (where the runtime has the syntax)", async (t) => {
    const AsyncFunction = (async () => {}).constructor;
    let body;
    try {
      body = new AsyncFunction(
        "start", "opts", "isRunning",
        "let url; { await using c = await start(opts); url = c.url; if (!(await isRunning(url))) throw new Error('not up'); } return isRunning(url);",
      );
    } catch {
      t.skip(`no \`await using\` in Node ${process.version}`);
      return;
    }
    assert.equal(await body(start, { port: 0, fixture }, isRunning), false, "disposed at the end of the block");
  });

  test("top-level launch closes its own server when launching fails", async () => {
    const before = await freePort();
    const e = await launch("/bin/true", { port: 0, fixture }).catch((err) => err);
    assert.ok(e instanceof UnsupportedError, "a fixture server cannot launch");
    assert.equal(await isRunning({ port: before }), false);
  });

  test("a binary that does not exist: HANGUI_BIN is not replaced by a download", async () => {
    const e = await start({ port: 0, fixture, binary: join(tmpdir(), "no-such-hangui") }).catch((err) => err);
    assert.equal(e.code, "binary_not_found");
  });
});
