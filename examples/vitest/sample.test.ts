// Runs against the conformance fixture (HANGUI_FIXTURE=…/sample-app.json).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { NotFoundError } from "hangui";
import { useHangui } from "hangui/test";

describe.runIf(process.env.HANGUI_FIXTURE)("sample-app (fixture)", () => {
  const hangui = useHangui({ hooks: { beforeAll, afterAll } });
  beforeEach(() => hangui.client.resetFixture());

  test("toggle the proxy check box", async () => {
    const proxy = hangui.locator('*[id="proxyCheck"]');
    await proxy.toggle();
    const node = await proxy.wait({ state: "checked" });
    expect(node.name).toBe("Enable proxy");
  });

  test("type into the host field", async () => {
    const host = hangui.locator('*[id="hostInput"]');
    await host.setValue("example.org");
    expect(await host.text()).toBe("example.org");
  });

  test("errors say what to fix", async () => {
    await expect(hangui.client.find('button[name="Nope"]')).rejects.toBeInstanceOf(NotFoundError);
    expect(await hangui.locator('button[name~="scan"]').count()).toBe(2);
  });
});
