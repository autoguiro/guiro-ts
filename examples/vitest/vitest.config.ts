import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One hangui for the whole run: started here (or the running one is
    // used), handed to the workers through HANGUI_URL/HANGUI_TOKEN.
    // Without a fixture this is simply: globalSetup: "hangui/global-setup".
    globalSetup: "./global-setup.ts",
    // GUI tests share one desktop: run files one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
