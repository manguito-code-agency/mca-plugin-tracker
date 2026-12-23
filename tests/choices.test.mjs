import { test } from "node:test";
import assert from "node:assert/strict";
import { seam } from "../lib/kit.mjs";
import { world } from "./helpers/scenarios.mjs";

const chose = (adapter) => JSON.stringify({ adapter });

const rows = [
  ["the workspace chose", chose("linear"), "linear"],
  ["no variable", undefined, "github"],
  ["an unreadable variable", "{", "github"],
  ["a variable that is no object", "null", "github"],
  ["a value that is not allowed", chose("jira"), "github"],
];

for (const [name, choices, adapter] of rows) {
  test(`adapter with ${name}`, () => {
    const { options } = world("github");
    const env = { ...options.env, MCA_PLUGIN_CHOICES: choices };
    assert.equal(seam({ ...options, env }).config.adapter, adapter);
  });
}
