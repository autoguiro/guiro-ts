// Runs against the conformance fixture (HANGUI_FIXTURE=…/sample-app.json).
// Jest defines beforeAll/afterAll as globals: useHangui() registers itself.

const { AmbiguousError } = require("hangui");
const { useHangui } = require("hangui/test");

const run = process.env.HANGUI_FIXTURE ? describe : describe.skip;

run("sample-app (fixture)", () => {
  const hangui = useHangui();
  beforeEach(() => hangui.client.resetFixture());

  test("press Scan", async () => {
    const result = await hangui.locator('button[name="Scan"]').invoke();
    expect(result.via).toBe("semantic");
  });

  test("an ambiguous selector lists the candidates", async () => {
    const err = await hangui.locator("button").invoke({ timeout: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(AmbiguousError);
    expect(err.candidates).toHaveLength(3);
  });
});
