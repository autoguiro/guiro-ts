// The client of contracts.md §11: lifecycle (§11.2) and surface (§11.3).

import { writeFile } from "node:fs/promises";
import type { ChildProcess } from "node:child_process";

import { ensureBinary, type EnsureBinaryOptions } from "./binary.js";
import {
  isLoopback,
  resolvePort,
  resolveStartTimeout,
  resolveTimeout,
  resolveToken,
  resolveUrl,
  type AddressOptions,
} from "./config.js";
import { NotFoundError, NotRunningError, ProtocolMismatchError } from "./errors.js";
import { rawRequest, Transport } from "./http.js";
import { PROTOCOL } from "./protocol.js";
import { spawnServer } from "./server.js";
import type {
  ActionResult,
  Check,
  Health,
  LaunchInfo,
  MouseButton,
  Node,
  Point,
  SelectorInfo,
  Source,
  State,
} from "./types.js";
import { VERSION } from "./version.js";

// `await using` needs Symbol.asyncDispose; Node 18 does not have it yet. The
// registered symbol is the one Node itself uses where it has it.
const asyncDispose: typeof Symbol.asyncDispose =
  (Symbol as { asyncDispose?: typeof Symbol.asyncDispose }).asyncDispose ??
  (Symbol.for("nodejs.asyncDispose") as typeof Symbol.asyncDispose);
if (!(Symbol as { asyncDispose?: symbol }).asyncDispose) {
  Object.defineProperty(Symbol, "asyncDispose", { value: asyncDispose });
}

export interface ConnectOptions extends AddressOptions {
  /** Bearer token (else `HANGUI_TOKEN`, else the state file of a local port). */
  token?: string;
  /** Default timeout of actions and waits, ms (else `HANGUI_TIMEOUT_MS`, 5000). */
  timeout?: number;
}

export interface StartOptions extends ConnectOptions, EnsureBinaryOptions {
  /** Serve this recorded tree instead of the OS (`--fixture`). */
  fixture?: string;
  /** More `hangui serve` arguments, `["--keep-apps"]`. */
  args?: string[];
  /** How long to wait for the ready line, ms (else `HANGUI_START_TIMEOUT_MS`, 10000). */
  startTimeout?: number;
}

/** Per-call options of everything that waits on the server. */
export interface TimeoutOptions {
  /** ms; the client's default when absent. `0` — one attempt. */
  timeout?: number;
}

export interface ActOptions extends TimeoutOptions {
  /** Only semantic actions: no in-process or OS input fallback. */
  noFallback?: boolean;
}

export interface ClickOptions extends ActOptions {
  button?: MouseButton;
  count?: number;
}

export interface TreeOptions {
  selector?: string;
  depth?: number;
  /** Also offscreen and invisible nodes. */
  all?: boolean;
  source?: Source;
}

export interface LaunchOptions {
  args?: string[];
  /** Added to the environment of the application. */
  env?: Record<string, string>;
  cwd?: string;
  probe?: "auto" | "qt5" | "qt6" | "none";
  cdp?: boolean;
  /** How long to wait for the application to appear, ms (server default 10000). */
  timeout?: number;
}

export type InspectTarget = string | { at: Point } | { focused: true };

export type ScreenshotTarget = { selector: string } | { app: string } | { screen: true };

export interface ScreenshotOptions extends TimeoutOptions {
  /** Also write the PNG to this file. */
  path?: string;
}

export interface WaitOptions extends TimeoutOptions {
  /** Wait for this state too (`checked`, `enabled`, …). */
  state?: State | (string & {});
}

/** Whether a hangui answers at the address (`GET /v1/health`, ≤1 s). Never throws. */
export async function isRunning(opts: AddressOptions | string = {}): Promise<boolean> {
  const url = typeof opts === "string" ? opts : resolveUrl(opts);
  return (await health(url, 1000)) !== undefined;
}

async function health(url: string, timeoutMs: number): Promise<Health | undefined> {
  try {
    const res = await rawRequest(url, { method: "GET", path: "/v1/health", timeoutMs });
    if (res.status !== 200) return undefined;
    const body = JSON.parse(res.body.toString("utf8")) as Partial<Health>;
    return body.name === "hangui" ? (body as Health) : undefined;
  } catch {
    return undefined;
  }
}

function checkProtocol(url: string, h: Health): void {
  if (h.protocol === PROTOCOL) return;
  const want = h.protocol > PROTOCOL ? `hangui-js ${h.version} (npm i -D hangui@${h.version})` : `hangui ${VERSION}`;
  throw new ProtocolMismatchError("protocol_mismatch", {
    detail: `hangui ${h.version} at ${url} speaks protocol ${h.protocol}; this SDK (hangui-js ${VERSION}) speaks protocol ${PROTOCOL}`,
    fix: `install ${want}, so that both sides speak the same protocol`,
  });
}

/** Connect to a running hangui; `not_running` if none answers (contracts.md §11.2). */
export async function connect(opts: ConnectOptions = {}): Promise<Hangui> {
  const url = resolveUrl(opts);
  const h = await health(url, 1000);
  if (!h) {
    throw new NotRunningError("not_running", {
      detail: `no hangui answers at ${url}`,
      fix: "start one with `hangui serve` or use start(), which starts its own",
    });
  }
  checkProtocol(url, h);
  return new Hangui(url, resolveToken(url, opts.token), h, resolveTimeout(opts.timeout), undefined);
}

/**
 * A hangui to work with: the one already on the port (not stopped by
 * `close()`), or an own `hangui serve` (stopped by `close()`). `port: 0` —
 * always an own server on a free port (contracts.md §11.2).
 */
export async function start(opts: StartOptions = {}): Promise<Hangui> {
  const port = resolvePort(opts);
  if (port !== 0) {
    const url = opts.url ? resolveUrl(opts) : `http://127.0.0.1:${port}`;
    const h = await health(url, 1000);
    if (h) {
      checkProtocol(url, h);
      return new Hangui(url, resolveToken(url, opts.token), h, resolveTimeout(opts.timeout), undefined);
    }
    if (opts.url && !isLoopback(url)) {
      throw new NotRunningError("not_running", {
        detail: `no hangui answers at ${url}, and a server can only be started on this machine`,
        fix: "start `hangui serve` there, or give a local port",
      });
    }
  }
  const binary = await ensureBinary(opts);
  const server = await spawnServer({
    binary,
    port,
    fixture: opts.fixture,
    args: opts.args,
    startTimeoutMs: resolveStartTimeout(opts.startTimeout),
  });
  const token = opts.token ?? server.token;
  const h = (await health(server.url, 5000)) ?? {
    name: "hangui",
    version: VERSION,
    protocol: PROTOCOL,
    pid: server.pid,
    fixture: Boolean(opts.fixture),
  };
  const client = new Hangui(server.url, token, h, resolveTimeout(opts.timeout), {
    child: server.child,
    logPath: server.logPath,
  });
  try {
    checkProtocol(server.url, h);
  } catch (err) {
    await client.close();
    throw err;
  }
  return client;
}

/**
 * Start a hangui (or use the running one) and launch an application in it.
 * The `App` owns the client: `app.close()` closes the application and the
 * server, if this call started it (contracts.md §11.2).
 */
export async function launch(command: string, opts: LaunchOptions & StartOptions = {}): Promise<App> {
  const client = await start(opts);
  try {
    const app = await client.launch(command, opts);
    app._ownsClient = true;
    return app;
  } catch (err) {
    await client.close();
    throw err;
  }
}

interface OwnServer {
  child: ChildProcess;
  logPath: string;
}

/** A connection to one hangui server (contracts.md §11.3). */
export class Hangui {
  /** Server address, `http://127.0.0.1:7357`. */
  readonly url: string;
  /** Version of the server. */
  readonly version: string;
  readonly protocol: number;
  /** Process id of the server. */
  readonly pid: number;
  /** Whether the server answers from a recorded tree (`--fixture`). */
  readonly fixture: boolean;
  /** Whether `close()` stops the server: this client started it. */
  readonly ownsServer: boolean;
  /** The server's stderr log, when this client started it. */
  readonly logPath: string | undefined;
  /** Default timeout of actions and waits, ms. */
  readonly timeout: number;

  private readonly transport: Transport;
  private readonly own: OwnServer | undefined;
  private readonly launched = new Set<number>();
  private closed = false;

  /** @internal Use `connect()` or `start()`. */
  constructor(url: string, token: string | undefined, h: Health, timeout: number, own: OwnServer | undefined) {
    this.url = url;
    this.version = h.version;
    this.protocol = h.protocol;
    this.pid = h.pid;
    this.fixture = h.fixture;
    this.timeout = timeout;
    this.own = own;
    this.ownsServer = own !== undefined;
    this.logPath = own?.logPath;
    this.transport = new Transport(url, token);
  }

  /** @internal The bearer token, for handing the server to test workers. */
  _token(): string | undefined {
    return this.transport.token;
  }

  /** @internal */
  call<T>(method: "GET" | "POST", path: string, body?: object, serverTimeoutMs?: number): Promise<T> {
    return this.transport.call<T>(method, path, body, serverTimeoutMs);
  }

  private t(opts?: TimeoutOptions): number {
    return opts?.timeout ?? this.timeout;
  }

  /** Server facts (`GET /v1/health`). */
  health(): Promise<Health> {
    return this.call<Health>("GET", "/v1/health");
  }

  /** Running applications, each with its `sources`. */
  async apps(): Promise<Node[]> {
    return (await this.call<{ apps: Node[] }>("GET", "/v1/apps")).apps;
  }

  /** Environment checks; for `app` — the sources it can be read with. */
  async doctor(app?: string): Promise<Check[]> {
    const q = app === undefined ? "" : `?app=${encodeURIComponent(app)}`;
    return (await this.call<{ checks: Check[] }>("GET", `/v1/doctor${q}`)).checks;
  }

  /** Start an application and wait until it is in the tree. Closed by
   * `close()` of this client unless closed before. */
  async launch(command: string, opts: LaunchOptions = {}): Promise<App> {
    const body: Record<string, unknown> = { command };
    if (opts.args) body.args = opts.args;
    if (opts.env) body.env = opts.env;
    if (opts.cwd) body.cwd = opts.cwd;
    if (opts.probe) body.probe = opts.probe;
    if (opts.cdp !== undefined) body.cdp = opts.cdp;
    if (opts.timeout !== undefined) body.timeout_ms = opts.timeout;
    const info = await this.call<LaunchInfo>("POST", "/v1/launch", body, opts.timeout ?? 10_000);
    this.launched.add(info.pid);
    return new App(this, info);
  }

  /** @internal Close an application this client launched. */
  async closeApp(pid: number, timeout?: number): Promise<{ ok: boolean; killed: boolean }> {
    const body: Record<string, unknown> = { pid };
    if (timeout !== undefined) body.timeout_ms = timeout;
    const res = await this.call<{ ok: boolean; killed: boolean }>("POST", "/v1/close", body, timeout ?? 5000);
    this.launched.delete(pid);
    return res;
  }

  /** The tree as nodes: one root — the node, several — an array. */
  tree(opts?: TreeOptions): Promise<Node | Node[]>;
  /** The tree as text (contracts.md §5), the map a person or an AI reads. */
  tree(opts: TreeOptions & { format: "text" }): Promise<string>;
  async tree(opts: TreeOptions & { format?: "json" | "text" } = {}): Promise<Node | Node[] | string> {
    const body: Record<string, unknown> = {};
    if (opts.selector !== undefined) body.selector = opts.selector;
    if (opts.depth !== undefined) body.depth = opts.depth;
    if (opts.all !== undefined) body.all = opts.all;
    if (opts.source !== undefined) body.source = opts.source;
    if (opts.format === "text") {
      body.format = "text";
      return (await this.call<{ text: string }>("POST", "/v1/tree", body)).text;
    }
    return this.call<Node | Node[]>("POST", "/v1/tree", body);
  }

  /** Every match of the selector. None → `NotFoundError` (after `timeout`, if
   * given: by default one attempt). */
  async find(selector: string, opts: TimeoutOptions = {}): Promise<Node[]> {
    const timeout = opts.timeout ?? 0;
    return (await this.call<{ nodes: Node[] }>("POST", "/v1/find", { selector, timeout_ms: timeout }, timeout)).nodes;
  }

  /** One element: by selector (waits for exactly one), at a screen point, or the focus. */
  async inspect(target: InspectTarget, opts: TimeoutOptions = {}): Promise<Node> {
    const timeout = this.t(opts);
    const body = typeof target === "string" ? { selector: target } : { ...target };
    return this.call<Node>("POST", "/v1/inspect", { ...body, timeout_ms: timeout }, timeout);
  }

  /** Wait until the selector matches (and has `state`); returns the element. */
  wait(selector: string, opts?: WaitOptions): Promise<Node>;
  /** Wait until the selector matches nothing. */
  wait(selector: string, opts: WaitOptions & { gone: true }): Promise<void>;
  async wait(selector: string, opts: WaitOptions & { gone?: boolean } = {}): Promise<Node | void> {
    const timeout = this.t(opts);
    const body: Record<string, unknown> = { selector, timeout_ms: timeout };
    if (opts.gone) body.gone = true;
    if (opts.state !== undefined) body.state = opts.state;
    const res = await this.call<Node | { gone: true }>("POST", "/v1/wait", body, timeout);
    if (opts.gone) return;
    return res as Node;
  }

  /** PNG of an element, an application's window, or the screen. */
  async screenshot(target: ScreenshotTarget, opts: ScreenshotOptions = {}): Promise<Buffer> {
    const timeout = this.t(opts);
    const png = await this.call<Buffer>("POST", "/v1/screenshot", { ...target, timeout_ms: timeout }, timeout);
    if (opts.path) await writeFile(opts.path, png);
    return png;
  }

  /** A stable selector for an element, for a test (id, then name, then path). */
  async selectorFor(target: InspectTarget, opts: TimeoutOptions = {}): Promise<SelectorInfo> {
    const timeout = opts.timeout ?? 0;
    const body = typeof target === "string" ? { selector: target } : { ...target };
    return this.call<SelectorInfo>("POST", "/v1/selector", { ...body, timeout_ms: timeout }, timeout);
  }

  /** A lazy handle on the elements the selector matches: evaluated on each call. */
  locator(selector: string): Locator {
    return new Locator(this, selector);
  }

  /** Type text into the focused element. */
  type(text: string, opts: ActOptions = {}): Promise<ActionResult> {
    return this.act("type", undefined, { text }, opts);
  }

  /** Press a chord (`ctrl+s`, `enter`) into the focused element. */
  press(chord: string, opts: ActOptions = {}): Promise<ActionResult> {
    return this.act("key", undefined, { chord }, opts);
  }

  /** Bring a `--fixture` server back to the recorded tree. */
  async resetFixture(): Promise<void> {
    await this.call("POST", "/v1/fixture/reset");
  }

  /** @internal */
  act(action: string, selector: string | undefined, extra: Record<string, unknown>, opts: ActOptions): Promise<ActionResult> {
    const timeout = this.t(opts);
    const body: Record<string, unknown> = { action, ...extra, timeout_ms: timeout };
    if (selector !== undefined) body.selector = selector;
    if (opts.noFallback) body.no_fallback = true;
    return this.call<ActionResult>("POST", "/v1/act", body, timeout);
  }

  /**
   * Close the applications this client launched; stop the server if this
   * client started it (`shutdown`, then kill after 5 s). A server that was
   * already running is left alone. Safe to call twice.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const pid of [...this.launched]) {
      try {
        await this.closeApp(pid);
      } catch {
        // already gone
      }
    }
    if (!this.own) return;
    const child = this.own.child;
    if (child.exitCode !== null || child.signalCode !== null) return;
    // The child was unref'd at start so that a forgotten close() does not keep
    // the process alive; while we wait for it here, it must.
    child.ref();
    const exited = new Promise<void>((r) => child.once("exit", () => r()));
    try {
      await this.call("POST", "/v1/shutdown", undefined, 0);
    } catch {
      // gone or not answering: killed below
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), 5000)));
    const done = await Promise.race([exited.then(() => true), late]);
    clearTimeout(timer);
    if (!done) {
      child.kill("SIGKILL");
      let kill: NodeJS.Timeout | undefined;
      await Promise.race([exited, new Promise((r) => (kill = setTimeout(r, 2000)))]);
      clearTimeout(kill);
    }
  }

  async [asyncDispose](): Promise<void> {
    await this.close();
  }
}

/** An application launched through hangui (contracts.md §11.3). */
export class App {
  readonly pid: number;
  /** Application name, as in selectors (`application[name="…"]`). */
  readonly name: string;
  /** The application node when it appeared. */
  readonly node: Node;
  readonly sources: string[];
  /** Launch log of the application (stdout and stderr). */
  readonly log: string;
  readonly client: Hangui;
  /** @internal `close()` also closes the client (top-level `launch`). */
  _ownsClient = false;
  private closed = false;

  /** @internal Use `Hangui.launch()` or `launch()`. */
  constructor(client: Hangui, info: LaunchInfo) {
    this.client = client;
    this.pid = info.pid;
    this.node = info.app;
    this.name = info.app.name ?? info.app.app ?? "";
    this.sources = info.sources;
    this.log = info.log;
  }

  /** Selector of this application: `application[pid="N"]`. */
  get selector(): string {
    return `application[pid="${this.pid}"]`;
  }

  /** A locator inside this application. */
  locator(selector: string): Locator {
    return new Locator(this.client, `${this.selector} >> ${selector}`);
  }

  tree(opts?: Omit<TreeOptions, "selector"> & { selector?: string }): Promise<Node | Node[]>;
  tree(opts: Omit<TreeOptions, "selector"> & { selector?: string; format: "text" }): Promise<string>;
  tree(opts: Omit<TreeOptions, "selector"> & { selector?: string; format?: "json" | "text" } = {}): Promise<Node | Node[] | string> {
    const selector = opts.selector ? `${this.selector} >> ${opts.selector}` : this.selector;
    return this.client.tree({ ...opts, selector } as TreeOptions & { format: "text" });
  }

  /** PNG of the application's window. By name: the API takes no pid here
   * (`application[pid=…]` as a selector needs bounds the application node
   * may not have), so two instances of one application are ambiguous. */
  screenshot(opts: ScreenshotOptions = {}): Promise<Buffer> {
    return this.client.screenshot({ app: this.name }, opts);
  }

  /** Close the application (and the server of a top-level `launch`). */
  async close(opts: TimeoutOptions = {}): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.client.closeApp(this.pid, opts.timeout);
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    } finally {
      if (this._ownsClient) await this.client.close();
    }
  }

  async [asyncDispose](): Promise<void> {
    await this.close();
  }
}

/** A lazy selector (contracts.md §11.3): nothing is looked up until a call,
 * and every call looks it up again, with auto-wait. */
export class Locator {
  constructor(
    readonly client: Hangui,
    readonly selector: string,
  ) {}

  /** A locator for descendants: `<this> >> <selector>`. */
  locator(selector: string): Locator {
    return new Locator(this.client, `${this.selector} >> ${selector}`);
  }

  invoke(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("invoke", this.selector, {}, opts);
  }

  click(opts: ClickOptions = {}): Promise<ActionResult> {
    const extra: Record<string, unknown> = {};
    if (opts.button) extra.button = opts.button;
    if (opts.count !== undefined) extra.count = opts.count;
    return this.client.act("click", this.selector, extra, opts);
  }

  type(text: string, opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("type", this.selector, { text }, opts);
  }

  press(chord: string, opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("key", this.selector, { chord }, opts);
  }

  setValue(value: string, opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("set_value", this.selector, { value }, opts);
  }

  toggle(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("toggle", this.selector, {}, opts);
  }

  focus(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("focus", this.selector, {}, opts);
  }

  select(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("select", this.selector, {}, opts);
  }

  expand(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("expand", this.selector, {}, opts);
  }

  collapse(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("collapse", this.selector, {}, opts);
  }

  scrollIntoView(opts: ActOptions = {}): Promise<ActionResult> {
    return this.client.act("scroll_into_view", this.selector, {}, opts);
  }

  /** Wait until an element matches (and has `state`, if given); returns it. */
  wait(opts: WaitOptions = {}): Promise<Node> {
    return this.client.wait(this.selector, opts);
  }

  /** Wait until nothing matches. */
  waitGone(opts: TimeoutOptions = {}): Promise<void> {
    return this.client.wait(this.selector, { ...opts, gone: true });
  }

  /** Whether anything matches now (no waiting). */
  async exists(): Promise<boolean> {
    return (await this.count()) > 0;
  }

  /** How many elements match now (no waiting). */
  async count(): Promise<number> {
    try {
      return (await this.client.find(this.selector, { timeout: 0 })).length;
    } catch (err) {
      if (err instanceof NotFoundError) return 0;
      throw err;
    }
  }

  /** Every element that matches now (no waiting); none → empty array. */
  async all(): Promise<Node[]> {
    try {
      return await this.client.find(this.selector, { timeout: 0 });
    } catch (err) {
      if (err instanceof NotFoundError) return [];
      throw err;
    }
  }

  /** The element (waits for exactly one). */
  inspect(opts: TimeoutOptions = {}): Promise<Node> {
    return this.client.inspect(this.selector, opts);
  }

  /** `value`, else `name`, else "". */
  async text(opts: TimeoutOptions = {}): Promise<string> {
    const node = await this.inspect(opts);
    return node.value ?? node.name ?? "";
  }

  /** PNG of the element. */
  screenshot(opts: ScreenshotOptions = {}): Promise<Buffer> {
    return this.client.screenshot({ selector: this.selector }, opts);
  }

  toString(): string {
    return `Locator(${this.selector})`;
  }
}

