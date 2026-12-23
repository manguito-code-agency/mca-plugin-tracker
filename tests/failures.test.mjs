import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./helpers/scenarios.mjs";

const FAILURES = [
  ["github", "offline", 1, "error connecting to api.github.com"],
  ["github", "offline", 1, "dial tcp: lookup api.github.com: no such host"],
  ["github", "offline", 1, "HTTP 403: API rate limit exceeded"],
  ["github", "signed-out", 4, "To get started, run: gh auth login"],
  ["github", "signed-out", 1, "HTTP 401: Bad credentials"],
  [
    "github",
    "permission",
    1,
    "HTTP 403: Resource not accessible by integration",
  ],
  ["github", "plan-limit", 1, "You have reached the usage limit of your plan"],
  ["github", "provider-error", 1, "HTTP 502: Bad Gateway"],
  ["github", "provider-error", 1, "something odd"],
  ["linear", "offline", 5, "✗ error sending request: dns error"],
  ["linear", "offline", 5, "✗ rate limited"],
  ["linear", "signed-out", 4, "✗ No API key configured"],
  ["linear", "permission", 4, "✗ Forbidden"],
  ["linear", "permission", 6, "✗ A hook refused the write"],
  ["linear", "plan-limit", 1, "✗ You reached the free issue limit"],
  ["linear", "provider-error", 5, "✗ request timed out"],
  ["linear", "provider-error", 2, "error: unexpected argument"],
];

const ISSUE = { github: "12", linear: "ENG-12" };

for (const [adapter, reason, status, stderr] of FAILURES) {
  test(`${adapter}: exit ${status} "${stderr}" is staged as ${reason}`, async () => {
    const scene = world(adapter);
    scene.answer(() => ({ status, stderr }));
    const reply = await scene.run("comment", {
      issue: ISSUE[adapter],
      body: "Kept",
      branch: "feat/12",
    });
    assert.equal(reply.status, "staged");
    assert.equal(reply.reason, reason);
    assert.deepEqual(scene.files("pending"), [reply.entry]);
    const text = scene.text("pending", reply.entry);
    assert.match(text, new RegExp(`^reason: ${reason}$`, "m"));
    assert.match(text, /^tries: 1$/m);
    assert.match(text, /^branch: feat\/12$/m);
    assert.match(text, /\n---\nKept\n$/);
    assert.match(
      reply.entry,
      new RegExp(`^2026-03-02-${ISSUE[adapter]}-comment-1\\.md$`),
    );
  });
}

const GONE = [
  [
    "github",
    1,
    "GraphQL: Could not resolve to an issue with the number of 12.",
  ],
  ["linear", 3, "✗ Issue not found: ENG-12"],
];

for (const [adapter, status, stderr] of GONE) {
  test(`${adapter}: a missing issue is refused, not staged`, async () => {
    const scene = world(adapter);
    scene.answer(() => ({ status, stderr }));
    const reply = await scene.run("comment", {
      issue: ISSUE[adapter],
      body: "x",
    });
    assert.equal(reply.status, "refused");
    assert.deepEqual(scene.files("pending"), []);
  });
}

const BROKEN = [
  ["bad JSON", { stdout: "<html>oops" }, /not valid JSON/],
  ["huge output", { stdout: "x".repeat(1_100_000) }, /printed too much/],
  ["a hang", { hang: true }, /timed out/],
  ["a failure", { status: 1, stderr: "HTTP 401" }, /401|signed/],
];

for (const [name, answer, expected] of BROKEN) {
  for (const adapter of ["github", "linear"]) {
    test(`${adapter}: a read with ${name} is refused`, async () => {
      const scene = world(adapter);
      scene.answer(() => answer);
      const reply = await scene.run(
        "get",
        { issue: ISSUE[adapter] },
        { timeoutMs: answer.hang ? 20 : 5_000 },
      );
      assert.equal(reply.status, "refused");
      assert.match(reply.reason, expected);
    });
  }
}

test("a write that hangs is staged and marked as maybe sent", async () => {
  const scene = world("github");
  scene.answer(() => ({ hang: true }));
  const reply = await scene.run(
    "comment",
    { issue: "12", body: "x" },
    { timeoutMs: 20 },
  );
  assert.equal(reply.reason, "provider-error");
  assert.match(scene.text("pending", reply.entry), /^maybeSent: true$/m);
});

test("a create whose answer cannot be read is staged", async () => {
  const scene = world("linear");
  scene.answer(() => ({ stdout: "done, I think" }));
  const reply = await scene.run("create", { title: "New", body: "x" });
  assert.equal(reply.status, "staged");
  assert.match(reply.entry, /-new-create-1\.md$/);
});

test("a missing program stages the write", async () => {
  const scene = world("linear", { programs: ["gh"] });
  const reply = await scene.run("comment", { issue: "ENG-12", body: "x" });
  assert.equal(reply.status, "staged");
  assert.equal(reply.reason, "provider-error");
  assert.equal(scene.calls.length, 0);
});

test("token-looking text never reaches a reply", async () => {
  const scene = world("linear");
  scene.answer(() => ({ status: 4, stderr: "✗ bad key lin_api_abc123XYZ" }));
  const reply = await scene.run("comment", { issue: "ENG-12", body: "x" });
  assert.doesNotMatch(JSON.stringify(reply), /abc123XYZ/);
});
