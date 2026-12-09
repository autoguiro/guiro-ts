// `globalTeardown` for Jest, which takes it as a separate module:
//   globalTeardown: "hangui/global-teardown"
// Vitest and Playwright Test use the function `hangui/global-setup` returns.

import { hanguiGlobalTeardown } from "./global-setup.js";

export { hanguiGlobalTeardown };

export default function globalTeardown(): Promise<void> {
  return hanguiGlobalTeardown();
}
