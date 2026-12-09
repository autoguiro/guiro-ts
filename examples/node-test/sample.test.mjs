// node:test, no dependencies besides hangui. node:test has no hook globals:
// pass `before`/`after` as the hooks.
//   HANGUI_FIXTURE=…/sample-app.json node --test examples/node-test/sample.test.mjs

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { useHangui } from "hangui/test";

describe("sample-app (fixture)", { skip: !process.env.HANGUI_FIXTURE && "set HANGUI_FIXTURE" }, () => {
  // Own server on a free port for this file, stopped after it.
  const hangui = useHangui({ port: 0, fixture: process.env.HANGUI_FIXTURE, hooks: { beforeAll: before, afterAll: after } });
  beforeEach(() => hangui.client.resetFixture());

  test("the tab list, as the text map an AI reads", async () => {
    const text = await hangui.client.tree({ selector: "tab_list", format: "text" });
    assert.match(text, /tab "General" \[focused,selected\]/);
  });

  test("a stable selector for an element", async () => {
    const { selector } = await hangui.client.selectorFor('button[name="Scan"]');
    assert.equal(selector, 'application[name="sample-app"] >> *[id="scanButton"]');
  });
});
