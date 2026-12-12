// The accessibility scenario of guiro's docs/testing.md, the same in every
// SDK: 17 × 23 in gnome-calculator, then a wait for 391 on the display.
// Runs where gnome-calculator is installed and no fixture is set:
//   npx vitest run calculator

import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, test } from "vitest";
import { useApp } from "@autoguiro/guiro/test";

function installed(command: string): boolean {
  try {
    execFileSync("sh", ["-c", `command -v ${command}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe.runIf(!process.env.GUIRO_FIXTURE && process.platform === "linux" && installed("gnome-calculator"))(
  "gnome-calculator",
  () => {
    const calc = useApp("gnome-calculator", { hooks: { beforeAll, afterAll, beforeEach } });

    test("17 × 23 = 391", async () => {
      for (const key of ["1", "7", "×", "2", "3", "="]) {
        await calc.locator(`button[name="${key}"]`).invoke();
      }
      await calc.locator('edit[value~="391"]').wait();
    });
  },
);
