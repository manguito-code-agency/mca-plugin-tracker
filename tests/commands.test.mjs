import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setup, test as check } from "../lib/check.mjs";
import { world } from "./helpers/scenarios.mjs";
import { root } from "./helpers/genericity-patterns.mjs";

const COMMANDS = [
  ["setup", setup, "github", 0, 0, /gh auth login/],
  ["setup", setup, "github", 1, 1, /Not signed in/],
  ["setup", setup, "linear", 0, 0, /linear auth login --oauth/],
  ["setup", setup, "linear-mcp", 0, 0, /run \/mcp/],
  ["test", check, "github", 0, 0, /Signed in/],
  ["test", check, "linear", 0, 0, /Read your issues: 1/],
  ["test", check, "linear", 4, 1, /Not signed in/],
  ["test", check, "linear-mcp", 0, 0, /nothing runs here/],
];

for (const [name, command, adapter, status, code, output] of COMMANDS) {
  test(`${name} with ${adapter}, sign-in exit ${status}`, async () => {
    const scene = world(adapter);
    if (status) scene.answer(() => ({ status }));
    const said = [];
    const result = await command((line) => said.push(line), scene.options);
    assert.equal(result, code);
    assert.match(said.join("\n"), output);
    assert.ok(!scene.lines().join().includes("token"));
  });
}

function script(input, env) {
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [join(root, "bin/provide.mjs"), "pending"],
      { env },
    );
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => done({ code, reply: JSON.parse(text) }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

const SCRIPT = [
  ["", "done"],
  ["not json", "refused"],
  ["[1]", "refused"],
  [`{"body":"${"x".repeat(300_000)}"}`, "refused"],
];

for (const [input, status] of SCRIPT) {
  test(`the provider script answers ${status} to ${input.slice(0, 12)}`, async () => {
    const scene = world("github");
    const env = { ...scene.options.env, HOME: scene.home };
    const { code, reply } = await script(input, env);
    assert.equal(code, 0);
    assert.equal(reply.status, status);
  });
}

test("the skill and the manifest jobs agree", () => {
  const read = (file) => readFileSync(join(root, file), "utf8");
  const { jobs } = JSON.parse(read("mca-plugin.json")).provides.tracker;
  for (const job of jobs) {
    assert.ok(read("skills/issues/SKILL.md").includes(`\`${job}\``), job);
  }
});
