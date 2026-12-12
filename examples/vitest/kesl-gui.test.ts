// The acceptance test of the stand (batch 19 "Done"): launch kesl-gui with
// the Qt probe, press "View", wait for "Protection Center", close — no AI.
// Runs where kesl-gui is installed and no fixture is set:
//   KESL_GUI=/opt/kaspersky/kesl/libexec/kesl-gui npx vitest run kesl-gui

import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { useApp } from "@autoguiro/guiro/test";

const KESL_GUI = process.env.KESL_GUI ?? "/opt/kaspersky/kesl/libexec/kesl-gui";

describe.runIf(!process.env.GUIRO_FIXTURE && existsSync(KESL_GUI))("kesl-gui", () => {
  // Screenshot and text tree go to guiro-report/ when a test fails.
  const kesl = useApp(KESL_GUI, { probe: "qt5", timeout: 20_000, hooks: { beforeAll, afterAll, beforeEach } });

  test("View opens Protection Center", async () => {
    await kesl.locator('*[name="View"]').invoke();
    const page = await kesl.locator('pane[name="Protection Center"]').wait({ timeout: 10_000 });
    expect(page.name).toBe("Protection Center");
  });
});
