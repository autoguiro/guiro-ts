// Helpers for any test runner, without depending on one (contracts.md §11.5):
// a server for the file (`useGuiro`), an application per suite (`useApp`),
// and a screenshot plus the text tree of the application when a test fails.
//
// Hooks are taken from `opts.hooks`, else from the globals the runner defines
// (`beforeAll`/`afterAll`/`beforeEach`/`afterEach` of Jest, Vitest with
// `globals: true`). node:test: `{ hooks: { beforeAll: before, afterAll: after } }`.
// Playwright Test: `{ hooks: { beforeAll: test.beforeAll, afterAll: test.afterAll } }`.
// Failure artifacts and video are automatic on Vitest (`onTestFailed` of the
// test context); elsewhere wrap the test body in `withArtifacts` or call
// `capture` (Jest and node:test hooks do not know whether the test failed).
//
// Video: `{ video: "on" | "retain-on-failure" }` (else `GUIRO_VIDEO`, default
// `off`) records the application from the start of each test to its end. A
// failed test leaves `<name>.mp4`, `<name>.png` (with the marks of the last
// action) and `<name>.tree.txt` in the report folder; `retain-on-failure`
// drops the video of a passing test. A recording that cannot start is a
// message on stderr, never a failed test.

import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { start, type App, type Guiro, type LaunchOptions, type Locator, type StartOptions } from "./client.js";
import { makeError } from "./errors.js";
import type { Recording } from "./record.js";

type HookFn = (...args: any[]) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
type Hook = (fn: HookFn) => unknown;

/** The runner's hook registrars. Any may be absent. */
export interface Hooks {
  beforeAll?: Hook;
  afterAll?: Hook;
  beforeEach?: Hook;
  afterEach?: Hook;
}

export interface UseGuiroOptions extends StartOptions {
  /** Hook registrars; default — the runner's globals, if it defines them. */
  hooks?: Hooks;
}

export interface GuiroFixture {
  /** The client; available after setup (inside tests). */
  readonly client: Guiro;
  /** A lazy locator: usable before setup, resolved when called. */
  locator(selector: string): Locator;
  /** Start or connect (registered as `beforeAll` when hooks are found). */
  setup(): Promise<Guiro>;
  /** Close what setup started (registered as `afterAll`). */
  teardown(): Promise<void>;
}

/** `off` (default), `on` (every test keeps its video), `retain-on-failure`. */
export type VideoMode = "off" | "on" | "retain-on-failure";

export interface VideoOptions {
  /** Else `GUIRO_VIDEO`, else `off`. */
  video?: VideoMode;
  /** Where files go; else `GUIRO_REPORT_DIR`, else `guiro-report`. */
  reportDir?: string;
}

/** The mode: the option, else `GUIRO_VIDEO`, else `off`. Anything else is a usage error. */
export function videoMode(given?: string): VideoMode {
  const raw = (given ?? process.env.GUIRO_VIDEO ?? "").trim().toLowerCase();
  if (raw === "" || raw === "off") return "off";
  if (raw === "on" || raw === "retain-on-failure") return raw;
  throw makeError("usage", {
    detail: `video "${raw}" is not one of off, on, retain-on-failure`,
    fix: "set `video` or GUIRO_VIDEO to off, on or retain-on-failure",
  });
}

/** One test's recording: call `finish` when the test is over. */
export interface TestVideo {
  /** Stop; keep `<reportDir>/<name>.mp4` when the test failed or the mode is `on`. Never throws. Resolves to the path kept. */
  finish(failed: boolean): Promise<string | undefined>;
}

export interface UseAppOptions extends LaunchOptions, UseGuiroOptions, VideoOptions {
  /** Use this server fixture instead of one of its own. */
  guiro?: GuiroFixture;
}

export interface AppFixture {
  /** The application; available after setup (inside tests). */
  readonly app: App;
  /** A lazy locator inside the application: usable before setup. */
  locator(selector: string): Locator;
  setup(): Promise<App>;
  teardown(): Promise<void>;
  /** Save a screenshot (with marks) and the text tree of the application as
   * `<reportDir>/<name>.png` and `.tree.txt`; returns the paths written. Never
   * throws: a failing capture is written into the `.tree.txt`. */
  capture(name: string): Promise<string[]>;
  /** Start the video of one test when `video` is on; resolves to `undefined` when it is off or cannot start. */
  record(name: string): Promise<TestVideo | undefined>;
  /** Take an application started some other way (not by `setup`): it is captured and recorded like the launched one. */
  adopt(app: App): App;
}

function resolveHooks(hooks?: Hooks): Hooks {
  if (hooks) return hooks;
  const g = globalThis as Record<string, unknown>;
  const pick = (name: string): Hook | undefined => (typeof g[name] === "function" ? (g[name] as Hook) : undefined);
  return {
    beforeAll: pick("beforeAll"),
    afterAll: pick("afterAll"),
    beforeEach: pick("beforeEach"),
    afterEach: pick("afterEach"),
  };
}

function notReady(what: string): never {
  throw new Error(
    `guiro: the ${what} is not set up yet — use it inside a test, or register setup()/teardown() ` +
      "as beforeAll/afterAll (pass { hooks: { beforeAll, afterAll } } when the runner has no globals)",
  );
}

/** A server for the tests of this file: the one of `guiro/global-setup`
 * (GUIRO_URL), a running one, or an own one stopped in teardown. */
export function useGuiro(opts: UseGuiroOptions = {}): GuiroFixture {
  const { hooks: given, ...startOpts } = opts;
  let client: Guiro | undefined;
  let pending: Promise<Guiro> | undefined;
  const fixture: GuiroFixture = {
    get client(): Guiro {
      return client ?? notReady("guiro client");
    },
    locator(selector: string): Locator {
      return lazyLocator(() => fixture.client.locator(selector));
    },
    setup(): Promise<Guiro> {
      pending ??= start(startOpts).then((c) => (client = c));
      return pending;
    },
    async teardown(): Promise<void> {
      const c = client ?? (pending ? await pending.catch(() => undefined) : undefined);
      client = undefined;
      pending = undefined;
      await c?.close();
    },
  };
  const hooks = resolveHooks(given);
  hooks.beforeAll?.(() => fixture.setup().then(() => undefined));
  hooks.afterAll?.(() => fixture.teardown());
  return fixture;
}

/** An application for the tests of this file: launched in setup, closed in
 * teardown; on a failed test its screenshot and tree go to the report folder
 * (automatically on Vitest; elsewhere `withArtifacts` or `capture`). */
export function useApp(command: string, opts: UseAppOptions = {}): AppFixture {
  const { guiro: given, hooks: givenHooks, reportDir, video: videoOpt, ...rest } = opts;
  const mode = videoMode(videoOpt);
  const hooks = resolveHooks(givenHooks);
  const own = given === undefined;
  // An own server fixture registers no hooks of its own: ours run it in order.
  const server = given ?? useGuiro({ ...rest, hooks: {} });
  let app: App | undefined;
  let pending: Promise<App> | undefined;
  const fixture: AppFixture = {
    get app(): App {
      return app ?? notReady("application");
    },
    locator(selector: string): Locator {
      return lazyLocator(() => fixture.app.locator(selector));
    },
    setup(): Promise<App> {
      pending ??= server.setup().then(async (client) => (app = await client.launch(command, rest)));
      return pending;
    },
    async teardown(): Promise<void> {
      const a = app ?? (pending ? await pending.catch(() => undefined) : undefined);
      app = undefined;
      pending = undefined;
      try {
        await a?.close();
      } finally {
        if (own) await server.teardown();
      }
    },
    capture(name: string): Promise<string[]> {
      return app ? captureFailure(app, name, reportDir) : Promise.resolve([]);
    },
    record(name: string): Promise<TestVideo | undefined> {
      return app ? recordTest(app, name, { video: mode, reportDir }) : Promise.resolve(undefined);
    },
    adopt(a: App): App {
      return (app = a);
    },
  };
  hooks.beforeAll?.(() => fixture.setup().then(() => undefined));
  hooks.afterAll?.(() => fixture.teardown());
  // Vitest passes a test context with onTestFailed. Rest parameters keep the
  // function's arity 0: Jest treats a hook that declares a parameter as one
  // that calls `done`, and would wait forever.
  let testVideo: TestVideo | undefined;
  let testFailed = false;
  hooks.beforeEach?.((...args: unknown[]) => {
    const c = args[0] as { onTestFailed?: (fn: () => unknown) => void; task?: { name?: string } } | undefined;
    if (typeof c?.onTestFailed !== "function") return undefined;
    const name = c.task?.name ?? "test";
    testFailed = false;
    c.onTestFailed(() => {
      testFailed = true;
      return fixture.capture(name);
    });
    return fixture.record(name).then((v) => {
      testVideo = v;
    });
  });
  hooks.afterEach?.((...args: unknown[]) => {
    const c = args[0] as { task?: { result?: { state?: string } } } | undefined;
    const v = testVideo;
    testVideo = undefined;
    return v?.finish(testFailed || c?.task?.result?.state === "fail");
  });
  return fixture;
}

/**
 * Wrap a test body: record it when video is on, and when it throws save the
 * application's screenshot and tree, then rethrow. For runners whose hooks do
 * not know the outcome (Jest, node:test):
 * `test("x", withArtifacts(app, "x", async () => { … }))`. For an `App`,
 * `opts` sets `video` and `reportDir`; an `AppFixture` has its own.
 */
export function withArtifacts<A extends unknown[]>(
  target: AppFixture | App,
  name: string,
  body: (...args: A) => unknown,
  opts: VideoOptions = {},
): (...args: A) => Promise<void> {
  return async (...args: A) => {
    const video = "capture" in target ? await target.record(name) : await recordTest(target, name, opts);
    let failed = false;
    try {
      await body(...args);
    } catch (err) {
      failed = true;
      if ("capture" in target) await target.capture(name);
      else await captureFailure(target, name, opts.reportDir);
      throw err;
    } finally {
      await video?.finish(failed);
    }
  };
}

function reportFolder(reportDir?: string): string {
  return resolve(reportDir ?? process.env.GUIRO_REPORT_DIR ?? "guiro-report");
}

function baseName(name: string): string {
  return name.replace(/[^\w.-]+/g, "_").slice(0, 120) || "test";
}

/**
 * Start recording `app` for one test when the mode is on (the option, else
 * `GUIRO_VIDEO`). Resolves to `undefined` when it is off, and when it cannot
 * start (no codec, a server older than guiro 0.3.0, another recording
 * running): the reason goes to stderr and the test goes on.
 */
export async function recordTest(app: App, name: string, opts: VideoOptions = {}): Promise<TestVideo | undefined> {
  const mode = videoMode(opts.video);
  if (mode === "off") return undefined;
  let rec: Recording;
  try {
    rec = await app.startRecording();
  } catch (err) {
    process.stderr.write(`guiro: no video of "${name}": ${(err as Error).message}\n`);
    return undefined;
  }
  let kept: Promise<string | undefined> | undefined;
  return {
    finish(failed: boolean): Promise<string | undefined> {
      kept ??= (async () => {
        try {
          if (mode === "on" || failed) {
            const path = await rec.stop(join(reportFolder(opts.reportDir), `${baseName(name)}.mp4`));
            process.stderr.write(`guiro: video: ${path}\n`);
            return path;
          }
          await rec.stopBytes(); // only to free the server's recording slot
        } catch (err) {
          process.stderr.write(`guiro: video of "${name}" not saved: ${(err as Error).message}\n`);
        }
        return undefined;
      })();
      return kept;
    },
  };
}

/** Save `<dir>/<name>.png` (with the marks of the last action) and `<dir>/<name>.tree.txt` for an application. */
export async function captureFailure(app: App, name: string, reportDir?: string): Promise<string[]> {
  const dir = reportFolder(reportDir);
  const base = baseName(name);
  const written: string[] = [];
  const notes: string[] = [];
  try {
    await mkdir(dir, { recursive: true });
  } catch (err) {
    process.stderr.write(`guiro: cannot create ${dir}: ${(err as Error).message}\n`);
    return written;
  }
  try {
    const png = join(dir, `${base}.png`);
    await app.screenshot({ path: png, timeout: 2000, marks: app.client.supports("marks") });
    written.push(png);
  } catch (err) {
    notes.push(`screenshot failed: ${(err as Error).message}`);
  }
  let text: string;
  try {
    text = await app.tree({ format: "text" });
  } catch (err) {
    text = "";
    notes.push(`tree failed: ${(err as Error).message}`);
  }
  const txt = join(dir, `${base}.tree.txt`);
  try {
    await writeFile(txt, (notes.length ? `${notes.join("\n")}\n\n` : "") + text);
    written.push(txt);
  } catch (err) {
    process.stderr.write(`guiro: cannot write ${txt}: ${(err as Error).message}\n`);
  }
  if (written.length) process.stderr.write(`guiro: failure artifacts: ${written.join(", ")}\n`);
  return written;
}

/** A Locator whose client is resolved at call time. */
function lazyLocator(get: () => Locator): Locator {
  return new Proxy({} as Locator, {
    get(_target, prop) {
      const real = get();
      const value = Reflect.get(real, prop, real) as unknown;
      return typeof value === "function" ? (value as HookFn).bind(real) : value;
    },
  });
}
