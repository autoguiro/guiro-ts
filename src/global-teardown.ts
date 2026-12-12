// `globalTeardown` for Jest, which takes it as a separate module:
//   globalTeardown: "@autoguiro/guiro/global-teardown"
// Vitest and Playwright Test use the function `guiro/global-setup` returns.

import { guiroGlobalTeardown } from "./global-setup.js";

export { guiroGlobalTeardown };

export default function globalTeardown(): Promise<void> {
  return guiroGlobalTeardown();
}
