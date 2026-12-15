# guiro for TypeScript and JavaScript

Drive any desktop GUI from tests: find elements by selector, press, type,
wait, take screenshots — on Linux, Windows and macOS. This package is a thin
client of [guiro](https://github.com/autoguiro/guiro)'s local HTTP API
(`guiro serve`). It has no runtime dependencies, works from ESM and CommonJS,
ships TypeScript types, and needs Node 18 or newer.

The package does not contain guiro itself. When it needs a server and none is
running, it finds the `guiro` binary or downloads it from the guiro release
of the same version, checks its sha256 against a table built into the package,
and says so on stderr.

```sh
npm i -D @autoguiro/guiro
```

## A script in three lines

```js
import { launch } from "@autoguiro/guiro";

const app = await launch("gnome-calculator");
await app.locator('button[name="7"]').invoke();
await app.close(); // closes the application and the server launch() started
```

## In a test run

One server for the run, one application per test file, a screenshot and the
text tree of the application in `guiro-report/` when a test fails.

**Vitest** (`vitest.config.ts`; Playwright Test takes the same line):

```ts
export default defineConfig({ test: { globalSetup: "@autoguiro/guiro/global-setup", fileParallelism: false } });
```

```ts
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { useApp } from "@autoguiro/guiro/test";

const kesl = useApp("/opt/kaspersky/kesl/libexec/kesl-gui", {
  probe: "qt5",
  hooks: { beforeAll, afterAll, beforeEach }, // or `globals: true`
});

test("View opens Protection Center", async () => {
  await kesl.locator('*[name="View"]').invoke();
  await kesl.locator('pane[name="Protection Center"]').wait();
});
```

**Jest** (`jest.config.js`) — the globals `beforeAll`/`afterAll` are picked up
by themselves:

```js
module.exports = {
  globalSetup: "@autoguiro/guiro/global-setup",
  globalTeardown: "@autoguiro/guiro/global-teardown",
  maxWorkers: 1,
};
```

**node:test** has no hook globals; pass them:

```js
import { after, before } from "node:test";
import { useGuiro } from "@autoguiro/guiro/test";

const guiro = useGuiro({ hooks: { beforeAll: before, afterAll: after } });
```

`guiro/global-setup` uses a guiro that is already running on the port and
leaves it running; otherwise it starts one and stops it at the end. Workers
find it through `GUIRO_URL` and `GUIRO_TOKEN`. Failure artifacts are
automatic on Vitest; elsewhere wrap a test body in
`withArtifacts(kesl, "name", async () => …)` or call `kesl.capture("name")`.
Jest's default hook timeout is 5 s; the first run may download guiro, so give
`beforeAll` more (`testTimeout`, or a third argument).

Runnable examples: [`examples/`](examples/) — Vitest, Jest, `node:test` and a
plain `.mjs` script.

## Video and screenshots

Needs guiro 0.3.0 or newer; an older server gives an `UnsupportedError` with `fix: install guiro >= 0.3.0`, before any request.

```ts
await using rec = await app.startRecording();   // the window of `app`; guiro.startRecording() records the screen
await app.locator('button[name="Scan"]').invoke();
// leaving the block ends the recording; to keep the file: `await rec.stop("out/scan.mp4")` (try/finally works too)
const png = await app.screenshot({ marks: true }); // the window with the last action drawn in (also on guiro and locator)
```

`stop(path?)` writes an H.264 MP4 on the machine where the test runs and resolves to its path; `stopBytes()` returns the
bytes. Options: `{ fps, marks, maxSeconds, path }`. The first recording downloads Cisco's OpenH264 codec (about 1 MB) once
into the guiro cache (`GUIRO_DOWNLOAD=0` forbids it). *OpenH264 Video Codec provided by Cisco Systems, Inc.*: the
library is Cisco's, under Cisco's licence; guiro does not ship it.

In a test run, set `video` in `useApp(…, { video })` or `GUIRO_VIDEO` to `off` (the default), `on` or `retain-on-failure`:

```
GUIRO_VIDEO=retain-on-failure npx vitest run
```

Each test is recorded from its start to its end. A failed test leaves `<test>.mp4`, `<test>.png` (the window, with the
marks of the last action) and `<test>.tree.txt` in `guiro-report/` (`GUIRO_REPORT_DIR`); a passing test keeps its video only
with `on`. On Vitest this is automatic. Jest and node:test hooks do not know whether the test failed, so there wrap the
test body, as for the other failure artifacts: `test("x", withArtifacts(app, "x", async () => { … }, { video: "retain-on-failure" }))`
(with an `AppFixture` from `useApp`, `withArtifacts(fixture, …)` takes its settings from the fixture). A recording that
cannot start is a message on stderr and never fails the test. `examples/vitest/video-on-failure.test.ts` fails on purpose to
show the files.

## Writing a test (with or without an AI)

The guide [Writing a GUI test](https://github.com/autoguiro/guiro/blob/master/docs/testing.md) is the short version of everything
below, for an AI agent that was given only this package: explore the
application with `guiro mcp` (`snapshot`, `selector_for`), then write the
test with **selectors** (never `eN` refs), actions (they wait by themselves)
and a wait for the expected state. No sleeps, no coordinates.

Install with `npm i -D @autoguiro/guiro`; `useApp` (or `launch`) joins a running `guiro serve` or starts one, downloading guiro on first use (`GUIRO_BIN`, `GUIRO_DOWNLOAD=0`, `npx guiro fetch` for CI, see Settings).

```ts
const calc = useApp("gnome-calculator", { hooks: { beforeAll, afterAll, beforeEach } });

test("17 × 23 = 391", async () => {
  for (const key of ["1", "7", "×", "2", "3", "="]) await calc.locator(`button[name="${key}"]`).invoke();
  await calc.locator('edit[value~="391"]').wait();
});
```

| Error | What to change |
|---|---|
| `NotFoundError` | the selector: compare with `candidates` in the message |
| `AmbiguousError` | add `id`, a parent step or `:nth(N)` |
| `DisabledError` | wait for the state that enables the element |
| `TimeoutError` | the expected state, or `{ timeout }` |
| `ProtocolMismatchError` | install guiro of this package's version |
| `BinaryNotFoundError` | `GUIRO_BIN`, or allow the download |

`examples/` holds the same two scenarios as every other guiro SDK:
gnome-calculator (`1 7 × 2 3 =` → `391`, accessibility) and kesl-gui
(`View` → `Protection Center`, Qt probe).

## API

```ts
import { connect, ensureBinary, isRunning, launch, start } from "@autoguiro/guiro";
```

| | |
|---|---|
| `isRunning(opts?)` | whether a guiro answers (`GET /v1/health`, 1 s); never throws |
| `connect(opts?)` | the running server; none → `NotRunningError` |
| `start(opts?)` | the running server, or an own `guiro serve`; `port: 0` — always own, on a free port |
| `launch(command, opts?)` | `start()` + `client.launch()`; the `App` owns the server |
| `ensureBinary(opts?)` | the path to a guiro binary (found or downloaded), no server |

**`Guiro`** (the client): `apps()`, `launch(command, {args, env, cwd, probe, cdp, timeout})`,
`tree({selector, depth, all, source, format})`, `find(selector)`, `inspect(selector | {at} | {focused: true})`,
`wait(selector, {state, gone, timeout})`, `screenshot({selector} | {app} | {screen: true}, {path, marks})`,
`startRecording(selector | app | locator | nothing for the screen, {fps, marks, maxSeconds, path})`,
`supports(feature)`, `features`, `doctor(app?)`, `selectorFor(target)`, `locator(selector)`, `type(text)`,
`press(chord)`, `resetFixture()`, `close()`. `await using h = await start()` closes it at the end of the block.

**`App`**: `pid`, `name`, `locator(selector)` (scoped to `application[pid="N"]`), `tree()`,
`screenshot({marks})`, `startRecording()`, `close()`.

**`Recording`**: `id`, `width`, `height`, `fps`, `stop(path?)` (the MP4 on this machine; resolves to its path),
`stopBytes()`, and after the stop `frames`, `dropped`, `durationMs`, `truncated`. `await using` ends it.

**`Locator`** — lazy: the selector is looked up on every call, with auto-wait:
`invoke`, `click({button, count})`, `type(text)`, `press(chord)`, `setValue(v)`, `toggle`,
`focus`, `select`, `expand`, `collapse`, `scrollIntoView`, `wait({state})`, `waitGone()`,
`exists()`, `count()`, `all()`, `inspect()`, `text()` (`value`, else `name`), `screenshot({marks})`, `startRecording()`,
`locator(sub)` (`<this> >> <sub>`). Every action takes `timeout` and `noFallback`.

Selectors, roles, states and the JSON of nodes are guiro's:
[contracts.md](https://github.com/autoguiro/guiro/blob/v0.2.2/docs/plan/contracts.md) §1–§4.
A test addresses elements by selector only, and actions wait until exactly
one element matches and it is visible and enabled — no `sleep`.

### Errors

Every error is a `GuiroError` with `code`, `detail`, `fix`, `candidates`,
`status` and `cause`; its `message` holds all of them, for whoever fixes the
test. Subtypes by code: `NotFoundError`, `AmbiguousError`, `TimeoutError`
(`cause` is the last error before the deadline), `DisabledError`,
`UnsupportedError`, `PermissionDeniedError`, `StaleError`, `UsageError`,
`ForbiddenError`, `InternalError`, `PortInUseError`, and those of the SDK:
`NotRunningError`, `ProtocolMismatchError`, `ServerStartFailedError`,
`BinaryNotFoundError`, `DownloadFailedError`. A code this version does not
know arrives as `GuiroError` with that code.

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
| address | `url`, `port` | `GUIRO_URL`, `GUIRO_PORT` | `http://127.0.0.1:7357` |
| token | `token` | `GUIRO_TOKEN` | the server's state file (local ports) |
| binary | `binary` | `GUIRO_BIN` | `PATH`, cache, download |
| action timeout | `timeout` | `GUIRO_TIMEOUT_MS` | 5000 ms |
| server start | `startTimeout` | `GUIRO_START_TIMEOUT_MS` | 10000 ms |

### Finding the binary

1. `binary` / `GUIRO_BIN`, as is (a missing file is an error, never replaced by a download);
2. `guiro` on `PATH`, if `guiro version` reports the protocol of this SDK;
3. the cache: `<cache>/guiro/<version>/guiro[.exe]`, where `<cache>` is
   `GUIRO_CACHE_DIR`, else `$XDG_CACHE_HOME` or `~/.cache`, `%LOCALAPPDATA%`,
   `~/Library/Caches`;
4. download `guiro-<version>-<os>-<arch>.gz` from `GUIRO_DOWNLOAD_URL` (default:
   the GitHub releases of guiro), check sha256, write atomically; parallel
   processes wait for one download. `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` are
   honored. `GUIRO_DOWNLOAD=0` forbids it; `GUIRO_DOWNLOAD_TIMEOUT_MS`
   (120000) bounds it.

```
guiro: binary not found (GUIRO_BIN, PATH, cache) — downloading 0.2.2 for linux-x86_64
guiro: https://github.com/autoguiro/guiro/releases/download/v0.2.2/guiro-0.2.2-linux-x86_64.gz
guiro:   -> /home/u/.cache/guiro/0.2.2/guiro
guiro: 2.6 MB, sha256 ok, ready in 1.3 s
```

`npx guiro fetch` does the same from a console (for CI images) and prints the
path; `npx guiro <args>` runs the binary.

## Versions

The version of this package is the guiro version it is built for
(`GUIRO_VERSION`); it speaks protocol 1 of the HTTP API. A server with
another protocol is refused with `ProtocolMismatchError`, which names the
version to install.

## Development

```sh
npm ci
node scripts/fetch-release.mjs              # guiro binary + conformance suite → .guiro/
node scripts/fetch-release.mjs --from ../guiro/dist   # or a local guiro build
npm test                                    # build, then node:test: conformance, API, download, ESM/CJS
npm run typecheck && npm run lint
```

`npm test` runs guiro's conformance suite against
`guiro serve --port 0 --fixture sample-app.json`, the SDK surface on the same
fixture, the download path against a fake local release, and imports the
package from ESM and CommonJS. `scripts/generate.mjs` (part of `npm run build`)
writes `src/version.ts` from `GUIRO_VERSION` and `src/checksums.ts` from the
release's `checksums.json`.

## License

MIT
