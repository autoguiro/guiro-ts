import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One guiro for the whole run: started here (or the running one is
    // used), handed to the workers through GUIRO_URL/GUIRO_TOKEN.
    // Without a fixture this is simply: globalSetup: "@autoguiro/guiro/global-setup".
    globalSetup: "./global-setup.ts",
    // GUI tests share one desktop: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
