# Examples

| Folder | Runner | What |
|---|---|---|
| `vitest/` | Vitest | `globalSetup`, `useHangui`, and the kesl-gui acceptance test (`kesl-gui.test.ts`) |
| `jest/` | Jest | `globalSetup` + `globalTeardown`, hooks from Jest's globals |
| `node-test/` | `node:test` | an own server per file, hooks passed in |
| `plain/` | none | `launch()` in a plain `.mjs` script |

The sample tests run against hangui's conformance fixture, so they need no
desktop. `HANGUI_FIXTURE` is the examples' own variable, not the SDK's:

```sh
node scripts/fetch-release.mjs                    # from the repository root
export HANGUI_BIN=$PWD/.hangui/hangui             # hangui.exe on Windows
export HANGUI_FIXTURE=$PWD/.hangui/conformance/fixtures/sample-app.json
node --test examples/node-test/sample.test.mjs
(cd examples/vitest && npm install && npx vitest run)
(cd examples/jest && npm install && npx jest)
```

Against the desktop (no `HANGUI_FIXTURE`):

```sh
node examples/plain/launch.mjs                    # gnome-calculator / charmap.exe / TextEdit
KESL_GUI=/opt/kaspersky/kesl/libexec/kesl-gui npx vitest run kesl-gui   # in examples/vitest
```
