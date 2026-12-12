// node:test, no dependencies besides guiro. node:test has no hook globals:
// pass `before`/`after` as the hooks.
//   GUIRO_FIXTURE=…/sample-app.json node --test examples/node-test/sample.test.mjs

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { useGuiro } from "@autoguiro/guiro/test";

describe("sample-app (fixture)", { skip: !process.env.GUIRO_FIXTURE && "set GUIRO_FIXTURE" }, () => {
  // Own server on a free port for this file, stopped after it.
  const guiro = useGuiro({ port: 0, fixture: process.env.GUIRO_FIXTURE, hooks: { beforeAll: before, afterAll: after } });
  beforeEach(() => guiro.client.resetFixture());

  test("the tab list, as the text map an AI reads", async () => {
    const text = await guiro.client.tree({ selector: "tab_list", format: "text" });
    assert.match(text, /tab "General" \[focused,selected\]/);
  });

  test("a stable selector for an element", async () => {
    const { selector } = await guiro.client.selectorFor('button[name="Scan"]');
    assert.equal(selector, 'application[name="sample-app"] >> *[id="scanButton"]');
  });
});
