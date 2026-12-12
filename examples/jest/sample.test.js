// Runs against the conformance fixture (GUIRO_FIXTURE=…/sample-app.json).
// Jest defines beforeAll/afterAll as globals: useGuiro() registers itself.

const { AmbiguousError } = require("@autoguiro/guiro");
const { useGuiro } = require("@autoguiro/guiro/test");

const run = process.env.GUIRO_FIXTURE ? describe : describe.skip;

run("sample-app (fixture)", () => {
  const guiro = useGuiro();
  beforeEach(() => guiro.client.resetFixture());

  test("press Scan", async () => {
    const result = await guiro.locator('button[name="Scan"]').invoke();
    expect(result.via).toBe("semantic");
  });

  test("an ambiguous selector lists the candidates", async () => {
    const err = await guiro.locator("button").invoke({ timeout: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(AmbiguousError);
    expect(err.candidates).toHaveLength(3);
  });
});
