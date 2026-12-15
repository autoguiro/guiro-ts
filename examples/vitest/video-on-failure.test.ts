// A failing test leaves its evidence: the video, a screenshot with the mark of
// the click, and the tree. On the conformance fixture (GUIRO_FIXTURE=…):
//
//   GUIRO_EXAMPLE_FAILS=1 GUIRO_VIDEO=retain-on-failure GUIRO_REPORT_DIR=out npx vitest run video-on-failure
//
// leaves out/fails_on_purpose.mp4 (H.264), .png and .tree.txt. The passing
// test leaves nothing. Without GUIRO_EXAMPLE_FAILS the failing test is skipped.
//
// On a desktop, `useApp("gnome-calculator", { hooks: { beforeAll, afterAll, beforeEach, afterEach } })`
// launches the application and records each test the same way; the recorded
// sample application cannot be launched, so it is adopted below.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { App } from "@autoguiro/guiro";
import { useApp, useGuiro } from "@autoguiro/guiro/test";

describe.runIf(process.env.GUIRO_FIXTURE)("video on failure (fixture)", () => {
  const server = useGuiro({ hooks: { beforeAll, afterAll } });
  // Before useApp's beforeEach, which starts the recording: the fixture's reset ends a recording.
  beforeEach(() => server.client.resetFixture());
  const sample = useApp("sample-app", { guiro: server, hooks: { beforeEach, afterEach } });
  beforeAll(() => {
    // registered after useGuiro's beforeAll, so the server is up by now
    sample.adopt(new App(server.client, { pid: 4242, app: { role: "application", name: "sample-app" }, sources: ["a11y"], log: "" }));
  });

  test("passes and leaves nothing", async () => {
    await sample.locator('button[name="Scan"]').invoke();
  });

  test.skipIf(!process.env.GUIRO_EXAMPLE_FAILS)("fails on purpose", async () => {
    const scan = sample.locator('button[name="Scan"]');
    await scan.invoke();
    expect(await scan.text()).toBe("Stop"); // the recorded sample application does not change the label
  });
});
