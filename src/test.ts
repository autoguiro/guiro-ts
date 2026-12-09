// Helpers for any test runner, without depending on one (contracts.md §11.5):
// a server for the file (`useHangui`), an application per suite (`useApp`),
// and a screenshot plus the text tree of the application when a test fails.
//
// Hooks are taken from `opts.hooks`, else from the globals the runner defines
// (`beforeAll`/`afterAll`/`beforeEach`/`afterEach` of Jest, Vitest with
// `globals: true`). node:test: `{ hooks: { beforeAll: before, afterAll: after } }`.
// Playwright Test: `{ hooks: { beforeAll: test.beforeAll, afterAll: test.afterAll } }`.
// Failure artifacts are automatic on Vitest (`onTestFailed` of the test
// context); elsewhere wrap the test body in `withArtifacts` or call `capture`.

import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { start, type App, type Hangui, type LaunchOptions, type Locator, type StartOptions } from "./client.js";

type HookFn = (...args: any[]) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
type Hook = (fn: HookFn) => unknown;

/** The runner's hook registrars. Any may be absent. */
export interface Hooks {
  beforeAll?: Hook;
  afterAll?: Hook;
  beforeEach?: Hook;
  afterEach?: Hook;
}

export interface UseHanguiOptions extends StartOptions {
  /** Hook registrars; default — the runner's globals, if it defines them. */
  hooks?: Hooks;
}

export interface HanguiFixture {
  /** The client; available after setup (inside tests). */
  readonly client: Hangui;
  /** A lazy locator: usable before setup, resolved when called. */
  locator(selector: string): Locator;
  /** Start or connect (registered as `beforeAll` when hooks are found). */
  setup(): Promise<Hangui>;
  /** Close what setup started (registered as `afterAll`). */
  teardown(): Promise<void>;
}

export interface UseAppOptions extends LaunchOptions, UseHanguiOptions {
  /** Use this server fixture instead of one of its own. */
  hangui?: HanguiFixture;
  /** Where failure artifacts go; else `HANGUI_REPORT_DIR`, else `hangui-report`. */
  reportDir?: string;
}

export interface AppFixture {
  /** The application; available after setup (inside tests). */
  readonly app: App;
  /** A lazy locator inside the application: usable before setup. */
  locator(selector: string): Locator;
  setup(): Promise<App>;
  teardown(): Promise<void>;
  /** Save a screenshot and the text tree of the application as
   * `<reportDir>/<name>.png` and `.txt`; returns the paths written. Never
   * throws: a failing capture is written into the `.txt`. */
  capture(name: string): Promise<string[]>;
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
    `hangui: the ${what} is not set up yet — use it inside a test, or register setup()/teardown() ` +
      "as beforeAll/afterAll (pass { hooks: { beforeAll, afterAll } } when the runner has no globals)",
  );
}

/** A server for the tests of this file: the one of `hangui/global-setup`
 * (HANGUI_URL), a running one, or an own one stopped in teardown. */
export function useHangui(opts: UseHanguiOptions = {}): HanguiFixture {
  const { hooks: given, ...startOpts } = opts;
  let client: Hangui | undefined;
  let pending: Promise<Hangui> | undefined;
  const fixture: HanguiFixture = {
    get client(): Hangui {
      return client ?? notReady("hangui client");
    },
    locator(selector: string): Locator {
      return lazyLocator(() => fixture.client.locator(selector));
    },
    setup(): Promise<Hangui> {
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
  const { hangui: given, hooks: givenHooks, reportDir, ...rest } = opts;
  const hooks = resolveHooks(givenHooks);
  const own = given === undefined;
  // An own server fixture registers no hooks of its own: ours run it in order.
  const server = given ?? useHangui({ ...rest, hooks: {} });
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
  };
  hooks.beforeAll?.(() => fixture.setup().then(() => undefined));
  hooks.afterAll?.(() => fixture.teardown());
  // Vitest passes a test context with onTestFailed. Rest parameters keep the
  // function's arity 0: Jest treats a hook that declares a parameter as one
  // that calls `done`, and would wait forever.
  hooks.beforeEach?.((...args: unknown[]) => {
    const c = args[0] as { onTestFailed?: (fn: () => unknown) => void; task?: { name?: string } } | undefined;
    if (typeof c?.onTestFailed === "function") {
      c.onTestFailed(() => fixture.capture(c.task?.name ?? "test"));
    }
  });
  return fixture;
}

/**
 * Wrap a test body: when it throws, save the application's screenshot and
 * tree, then rethrow. For runners whose hooks do not know the outcome (Jest,
 * node:test): `test("x", withArtifacts(app, "x", async () => { … }))`.
 */
export function withArtifacts<A extends unknown[]>(
  target: AppFixture | App,
  name: string,
  body: (...args: A) => unknown,
): (...args: A) => Promise<void> {
  return async (...args: A) => {
    try {
      await body(...args);
    } catch (err) {
      if ("capture" in target) await target.capture(name);
      else await captureFailure(target, name);
      throw err;
    }
  };
}

/** Save `<dir>/<name>.png` and `<dir>/<name>.txt` for an application. */
export async function captureFailure(app: App, name: string, reportDir?: string): Promise<string[]> {
  const dir = resolve(reportDir ?? process.env.HANGUI_REPORT_DIR ?? "hangui-report");
  const base = name.replace(/[^\w.-]+/g, "_").slice(0, 120) || "test";
  const written: string[] = [];
  const notes: string[] = [];
  try {
    await mkdir(dir, { recursive: true });
  } catch (err) {
    process.stderr.write(`hangui: cannot create ${dir}: ${(err as Error).message}\n`);
    return written;
  }
  try {
    const png = join(dir, `${base}.png`);
    await app.screenshot({ path: png, timeout: 2000 });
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
  const txt = join(dir, `${base}.txt`);
  try {
    await writeFile(txt, (notes.length ? `${notes.join("\n")}\n\n` : "") + text);
    written.push(txt);
  } catch (err) {
    process.stderr.write(`hangui: cannot write ${txt}: ${(err as Error).message}\n`);
  }
  if (written.length) process.stderr.write(`hangui: failure artifacts: ${written.join(", ")}\n`);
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
