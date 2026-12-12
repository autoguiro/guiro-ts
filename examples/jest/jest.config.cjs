/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  // Without a fixture: globalSetup: "@autoguiro/guiro/global-setup".
  globalSetup: "./global-setup.cjs",
  globalTeardown: "@autoguiro/guiro/global-teardown",
  // GUI tests share one desktop.
  maxWorkers: 1,
  testTimeout: 30_000,
};
