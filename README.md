# hangui for TypeScript and JavaScript

Drive any desktop GUI from tests: find elements by selector, press, type,
wait, take screenshots — on Linux, Windows and macOS. This package is a thin
client of [hangui](https://github.com/insigmo/hangui)'s local HTTP API
(`hangui serve`). It has no runtime dependencies, works from ESM and CommonJS,
ships TypeScript types, and needs Node 18 or newer.

The package does not contain hangui itself. When it needs a server and none is
running, it finds the `hangui` binary or downloads it from the hangui release
of the same version, checks its sha256 against a table built into the package,
and says so on stderr.

```sh
npm i -D hangui
```

## A script in three lines

```js
import { launch } from "hangui";

const app = await launch("gnome-calculator");
await app.locator('button[name="7"]').invoke();
await app.close(); // closes the application and the server launch() started
```

## In a test run

One server for the run, one application per test file, a screenshot and the
text tree of the application in `hangui-report/` when a test fails.

**Vitest** (`vitest.config.ts`; Playwright Test takes the same line):

```ts
export default defineConfig({ test: { globalSetup: "hangui/global-setup", fileParallelism: false } });
```

```ts
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { useApp } from "hangui/test";

const kesl = useApp("/opt/kaspersky/kesl/libexec/kesl-gui", {
  probe: "qt5",
  hooks: { beforeAll, afterAll, beforeEach }, // or `globals: true`
});

test("View opens Protection Center", async () => {
  await kesl.locator('*[name="View"]').invoke();
  await kesl.locator('*[name="Protection Center"]').wait();
});
```

**Jest** (`jest.config.js`) — the globals `beforeAll`/`afterAll` are picked up
by themselves:

```js
module.exports = {
  globalSetup: "hangui/global-setup",
  globalTeardown: "hangui/global-teardown",
  maxWorkers: 1,
};
```

**node:test** has no hook globals; pass them:

```js
import { after, before } from "node:test";
import { useHangui } from "hangui/test";

const hangui = useHangui({ hooks: { beforeAll: before, afterAll: after } });
```

`hangui/global-setup` uses a hangui that is already running on the port and
leaves it running; otherwise it starts one and stops it at the end. Workers
find it through `HANGUI_URL` and `HANGUI_TOKEN`. Failure artifacts are
automatic on Vitest; elsewhere wrap a test body in
`withArtifacts(kesl, "name", async () => …)` or call `kesl.capture("name")`.
Jest's default hook timeout is 5 s; the first run may download hangui, so give
`beforeAll` more (`testTimeout`, or a third argument).

Runnable examples: [`examples/`](examples/) — Vitest, Jest, `node:test` and a
plain `.mjs` script.

## API

```ts
import { connect, ensureBinary, isRunning, launch, start } from "hangui";
```

| | |
|---|---|
| `isRunning(opts?)` | whether a hangui answers (`GET /v1/health`, 1 s); never throws |
| `connect(opts?)` | the running server; none → `NotRunningError` |
| `start(opts?)` | the running server, or an own `hangui serve`; `port: 0` — always own, on a free port |
| `launch(command, opts?)` | `start()` + `client.launch()`; the `App` owns the server |
| `ensureBinary(opts?)` | the path to a hangui binary (found or downloaded), no server |

**`Hangui`** (the client): `apps()`, `launch(command, {args, env, cwd, probe, cdp, timeout})`,
`tree({selector, depth, all, source, format})`, `find(selector)`, `inspect(selector | {at} | {focused: true})`,
`wait(selector, {state, gone, timeout})`, `screenshot({selector} | {app} | {screen: true}, {path})`,
`doctor(app?)`, `selectorFor(target)`, `locator(selector)`, `type(text)`, `press(chord)`,
`resetFixture()`, `close()`. `await using h = await start()` closes it at the end of the block.

**`App`**: `pid`, `name`, `locator(selector)` (scoped to `application[pid="N"]`), `tree()`,
`screenshot()`, `close()`.

**`Locator`** — lazy: the selector is looked up on every call, with auto-wait:
`invoke`, `click({button, count})`, `type(text)`, `press(chord)`, `setValue(v)`, `toggle`,
`focus`, `select`, `expand`, `collapse`, `scrollIntoView`, `wait({state})`, `waitGone()`,
`exists()`, `count()`, `all()`, `inspect()`, `text()` (`value`, else `name`), `screenshot()`,
`locator(sub)` (`<this> >> <sub>`). Every action takes `timeout` and `noFallback`.

Selectors, roles, states and the JSON of nodes are hangui's:
[contracts.md](https://github.com/insigmo/hangui/blob/v0.1.0/docs/plan/contracts.md) §1–§4.
A test addresses elements by selector only, and actions wait until exactly
one element matches and it is visible and enabled — no `sleep`.

### Errors

Every error is a `HanguiError` with `code`, `detail`, `fix`, `candidates`,
`status` and `cause`; its `message` holds all of them, for whoever fixes the
test. Subtypes by code: `NotFoundError`, `AmbiguousError`, `TimeoutError`
(`cause` is the last error before the deadline), `DisabledError`,
`UnsupportedError`, `PermissionDeniedError`, `StaleError`, `UsageError`,
`ForbiddenError`, `InternalError`, `PortInUseError`, and those of the SDK:
`NotRunningError`, `ProtocolMismatchError`, `ServerStartFailedError`,
`BinaryNotFoundError`, `DownloadFailedError`. A code this version does not
know arrives as `HanguiError` with that code.

```
ambiguous: 3 nodes match "button"
candidates:
  - application "sample-app" > window "Sample Application" > tab_panel "General" > group "Scan settings" > button "Scan"
  - application "sample-app" > window "Sample Application" > tab_panel "General" > group "Scan settings" > button "Scan now"
  - application "sample-app" > window "Sample Application" > tab_panel "General" > group "Scan settings" > button "Reports"
```

## Settings

The first that is set wins.

| | Argument | Environment | Default |
|---|---|---|---|
| address | `url`, `port` | `HANGUI_URL`, `HANGUI_PORT` | `http://127.0.0.1:7357` |
| token | `token` | `HANGUI_TOKEN` | the server's state file (local ports) |
| binary | `binary` | `HANGUI_BIN` | `PATH`, cache, download |
| action timeout | `timeout` | `HANGUI_TIMEOUT_MS` | 5000 ms |
| server start | `startTimeout` | `HANGUI_START_TIMEOUT_MS` | 10000 ms |

### Finding the binary

1. `binary` / `HANGUI_BIN`, as is (a missing file is an error, never replaced by a download);
2. `hangui` on `PATH`, if `hangui version` reports the protocol of this SDK;
3. the cache: `<cache>/hangui/<version>/hangui[.exe]`, where `<cache>` is
   `HANGUI_CACHE_DIR`, else `$XDG_CACHE_HOME` or `~/.cache`, `%LOCALAPPDATA%`,
   `~/Library/Caches`;
4. download `hangui-<version>-<os>-<arch>.gz` from `HANGUI_DOWNLOAD_URL` (default:
   the GitHub releases of hangui), check sha256, write atomically; parallel
   processes wait for one download. `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` are
   honored. `HANGUI_DOWNLOAD=0` forbids it; `HANGUI_DOWNLOAD_TIMEOUT_MS`
   (120000) bounds it.

```
hangui: binary not found (HANGUI_BIN, PATH, cache) — downloading 0.1.0 for linux-x86_64
hangui: https://github.com/insigmo/hangui/releases/download/v0.1.0/hangui-0.1.0-linux-x86_64.gz
hangui:   -> /home/u/.cache/hangui/0.1.0/hangui
hangui: 2.6 MB, sha256 ok, ready in 1.3 s
```

`npx hangui fetch` does the same from a console (for CI images) and prints the
path; `npx hangui <args>` runs the binary.

## Versions

The version of this package is the hangui version it is built for
(`HANGUI_VERSION`); it speaks protocol 1 of the HTTP API. A server with
another protocol is refused with `ProtocolMismatchError`, which names the
version to install.

## Development

```sh
npm ci
node scripts/fetch-release.mjs              # hangui binary + conformance suite → .hangui/
node scripts/fetch-release.mjs --from ../hangui/dist   # or a local hangui build
npm test                                    # build, then node:test: conformance, API, download, ESM/CJS
npm run typecheck && npm run lint
```

`npm test` runs hangui's conformance suite against
`hangui serve --port 0 --fixture sample-app.json`, the SDK surface on the same
fixture, the download path against a fake local release, and imports the
package from ESM and CommonJS. `scripts/generate.mjs` (part of `npm run build`)
writes `src/version.ts` from `HANGUI_VERSION` and `src/checksums.ts` from the
release's `checksums.json`.

## License

MIT
