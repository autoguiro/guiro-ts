// `globalSetup` for Vitest, Jest and Playwright Test (contracts.md §11.5): one
// server for the whole run; workers find it through HANGUI_URL/HANGUI_TOKEN.
//
//   // vitest.config.ts / playwright.config.ts
//   globalSetup: "hangui/global-setup"
//   // jest.config.js
//   globalSetup: "hangui/global-setup", globalTeardown: "hangui/global-teardown"
//
// A hangui already running on the port is used and left running (D17).

import { start, type Hangui, type StartOptions } from "./client.js";

const KEY = Symbol.for("hangui.globalSetup.client");

type Holder = { [KEY]?: Hangui };

/** Start (or find) the server for a test run and export its address to the
 * workers. Returns the teardown, which Vitest and Playwright call. */
export async function hanguiGlobalSetup(opts: StartOptions = {}): Promise<() => Promise<void>> {
  const client = await start(opts);
  (globalThis as Holder)[KEY] = client;
  process.env.HANGUI_URL = client.url;
  const token = client._token();
  if (token) process.env.HANGUI_TOKEN = token;
  return hanguiGlobalTeardown;
}

/** Stop what `hanguiGlobalSetup` started. Safe to call twice. */
export async function hanguiGlobalTeardown(): Promise<void> {
  const holder = globalThis as Holder;
  const client = holder[KEY];
  delete holder[KEY];
  await client?.close();
}

/** Vitest also reads named `setup`/`teardown`. */
export const setup = (): Promise<() => Promise<void>> => hanguiGlobalSetup();
export const teardown = hanguiGlobalTeardown;

/** The runners pass their own arguments (config, project); they are not ours. */
export default function globalSetup(): Promise<() => Promise<void>> {
  return hanguiGlobalSetup();
}
