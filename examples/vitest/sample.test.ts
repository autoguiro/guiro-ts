// Runs against the conformance fixture (GUIRO_FIXTURE=…/sample-app.json).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { NotFoundError } from "@autoguiro/guiro";
import { useGuiro } from "@autoguiro/guiro/test";

describe.runIf(process.env.GUIRO_FIXTURE)("sample-app (fixture)", () => {
  const guiro = useGuiro({ hooks: { beforeAll, afterAll } });
  beforeEach(() => guiro.client.resetFixture());

  test("toggle the proxy check box", async () => {
    const proxy = guiro.locator('*[id="proxyCheck"]');
    await proxy.toggle();
    const node = await proxy.wait({ state: "checked" });
    expect(node.name).toBe("Enable proxy");
  });

  test("type into the host field", async () => {
    const host = guiro.locator('*[id="hostInput"]');
    await host.setValue("example.org");
    expect(await host.text()).toBe("example.org");
  });

  test("errors say what to fix", async () => {
    await expect(guiro.client.find('button[name="Nope"]')).rejects.toBeInstanceOf(NotFoundError);
    expect(await guiro.locator('button[name~="scan"]').count()).toBe(2);
  });
});
