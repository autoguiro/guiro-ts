// `globalSetup` for Vitest, Jest and Playwright Test (contracts.md §11.5): one
// server for the whole run; workers find it through GUIRO_URL/GUIRO_TOKEN.
//
//   // vitest.config.ts / playwright.config.ts
//   globalSetup: "@autoguiro/guiro/global-setup"
//   // jest.config.js
//   globalSetup: "@autoguiro/guiro/global-setup", globalTeardown: "@autoguiro/guiro/global-teardown"
//
// A guiro already running on the port is used and left running (D17).

import { start, type Guiro, type StartOptions } from "./client.js";

const KEY = Symbol.for("guiro.globalSetup.client");

type Holder = { [KEY]?: Guiro };

/** Start (or find) the server for a test run and export its address to the
 * workers. Returns the teardown, which Vitest and Playwright call. */
export async function guiroGlobalSetup(opts: StartOptions = {}): Promise<() => Promise<void>> {
  const client = await start(opts);
  (globalThis as Holder)[KEY] = client;
  process.env.GUIRO_URL = client.url;
  const token = client._token();
  if (token) process.env.GUIRO_TOKEN = token;
  return guiroGlobalTeardown;
}

/** Stop what `guiroGlobalSetup` started. Safe to call twice. */
export async function guiroGlobalTeardown(): Promise<void> {
  const holder = globalThis as Holder;
  const client = holder[KEY];
  delete holder[KEY];
  await client?.close();
}

/** Vitest also reads named `setup`/`teardown`. */
export const setup = (): Promise<() => Promise<void>> => guiroGlobalSetup();
export const teardown = guiroGlobalTeardown;

/** The runners pass their own arguments (config, project); they are not ours. */
export default function globalSetup(): Promise<() => Promise<void>> {
  return guiroGlobalSetup();
}
