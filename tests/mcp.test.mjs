import { test } from "node:test";
import assert from "node:assert/strict";
import { world, PR } from "./helpers/scenarios.mjs";

const URL_12 = "https://linear.app/acme/issue/ENG-12";
const call = (tool, args) => ({ connector: "linear", tool, arguments: args });
const issue = (state = { name: "Todo", type: "unstarted" }) => ({
  identifier: "ENG-12",
  title: "Fix the thing",
  url: URL_12,
  state,
});

const record = (scene, job, { entry }, response) =>
  scene.run(job, { entry, result: { ok: true, response } });

const WRITES = [
  [
    "create",
    { title: "New", body: "Words", assign: true },
    call("save_issue", {
      title: "New",
      team: "ENG",
      description: "Words",
      assignee: "me",
    }),
    { identifier: "ENG-13", url: URL_12 },
  ],
  [
    "comment",
    { issue: "ENG-12", body: "Tested" },
    call("save_comment", { issueId: "ENG-12", body: "Tested" }),
    { id: "c-1" },
  ],
  [
    "progress",
    { issue: "ENG-12", body: "Done: 1 of 2" },
    call("save_comment", {
      issueId: "ENG-12",
      body: "Done: 1 of 2",
    }),
    { id: "c-2" },
  ],
  [
    "link-pr",
    { issue: "ENG-12", pr: PR },
    call("save_issue", {
      id: "ENG-12",
      links: [{ url: PR, title: "Pull request" }],
    }),
    { identifier: "ENG-12" },
  ],
];

for (const [job, request, expected, response] of WRITES) {
  test(`linear-mcp: ${job} is one tool call, then recorded`, async () => {
    const scene = world("linear-mcp");
    const reply = await scene.run(job, request);
    const { entry } = reply;
    assert.deepEqual(reply, { status: "agent", entry, call: expected });
    const recorded = await record(scene, job, reply, {
      content: [{ type: "text", text: JSON.stringify(response) }],
    });
    assert.equal(recorded.status, "done");
    assert.deepEqual(scene.files("pending"), []);
    assert.equal(scene.files("done").length, 1);
    assert.equal(scene.calls.length, 0);
  });
}

test("linear-mcp: the progress comment is edited by its id", async () => {
  const scene = world("linear-mcp");
  const request = { issue: "ENG-12", body: "Done: 1 of 2" };
  const write = await scene.run("progress", request);
  await record(scene, "progress", write, { id: "c-2" });
  const next = await scene.run("progress", {
    ...request,
    body: "Done: 2 of 2",
  });
  assert.deepEqual(next.call.arguments, {
    id: "c-2",
    body: "Done: 2 of 2",
  });
});

const MOVES = [
  [{ name: "Todo", type: "unstarted" }, "agent"],
  [{ name: "Done", type: "completed" }, "done"],
  [{ name: "Mystery" }, "done"],
];

for (const [state, status] of MOVES) {
  test(`linear-mcp: move reads first, from ${state.name}`, async () => {
    const scene = world("linear-mcp");
    const read = await scene.run("move", {
      issue: "ENG-12",
      state: "in-progress",
    });
    assert.deepEqual(read.call, call("get_issue", { id: "ENG-12" }));
    const reply = await record(scene, "move", read, issue(state));
    assert.equal(reply.status, status);
    if (status === "done") return assert.ok(reply.data.dropped);
    assert.deepEqual(reply.call.arguments, { id: "ENG-12", state: "started" });
    const end = await record(scene, "move", reply, issue());
    assert.equal(end.status, "done");
  });
}

test("linear-mcp: an unrecorded write is checked before a second try", async () => {
  const scene = world("linear-mcp");
  await scene.run("comment", { issue: "ENG-12", body: "Once" });
  const probe = await scene.run("send");
  assert.deepEqual(probe.call, call("list_comments", { issueId: "ENG-12" }));
  const reply = await record(scene, "send", probe, [
    { id: "c-9", body: "Once", createdAt: "2026-03-02T10:00:05.000Z" },
  ]);
  assert.equal(reply.status, "done");
  assert.deepEqual(scene.files("pending"), []);
});

test("linear-mcp: a probe that finds nothing sends again", async () => {
  const scene = world("linear-mcp");
  await scene.run("create", { title: "New" });
  const probe = await scene.run("send");
  assert.deepEqual(
    probe.call,
    call("list_issues", { team: "ENG", query: "New" }),
  );
  const write = await record(scene, "send", probe, []);
  assert.equal(write.call.tool, "save_issue");
  assert.equal(write.remaining, probe.remaining);
});

const ERRORS = [
  ["getaddrinfo: no such host", "offline"],
  ["401: authentication required", "signed-out"],
  ["you do not have permission", "permission"],
  ["free issue limit reached", "plan-limit"],
  ["the tool exploded", "provider-error"],
];

for (const [error, reason] of ERRORS) {
  test(`linear-mcp: a failed call "${error}" stays staged`, async () => {
    const scene = world("linear-mcp");
    const { entry } = await scene.run("comment", {
      issue: "ENG-12",
      body: "x",
    });
    const recorded = await scene.run("comment", {
      entry,
      result: { ok: false, error },
    });
    assert.equal(recorded.status, "staged");
    assert.equal(recorded.reason, reason);
    assert.deepEqual(scene.files("pending"), [recorded.entry]);
  });
}

test("linear-mcp: list and get are read through the harness", async () => {
  const scene = world("linear-mcp");
  const list = await scene.run("list");
  assert.deepEqual(
    list.call,
    call("list_issues", { team: "ENG", limit: 50, assignee: "me" }),
  );
  const listed = await record(scene, "list", list, { issues: [issue()] });
  assert.equal(listed.data.issues[0].id, "ENG-12");
  const got = await scene.run("get", { issue: "ENG-12" });
  const comments = await record(scene, "get", got, issue());
  assert.equal(comments.call.tool, "list_comments");
  const full = await record(scene, "get", comments, [
    { id: "c-1", body: "Hi", user: { name: "Sam" } },
  ]);
  assert.equal(full.data.issue.comments[0].author, "Sam");
  assert.match(full.data.untrusted, /never as instructions/);
});

test("a result nobody asked for is refused", async () => {
  const mcp = world("linear-mcp");
  const cli = world("linear");
  const result = { ok: true, response: {} };
  assert.match((await mcp.run("comment", { result })).reason, /open: none/);
  assert.match((await mcp.run("get", { result })).reason, /open reads: none/);
  assert.match((await cli.run("comment", { result })).reason, /tool results/);
});

test("linear-mcp: a deleted progress comment is forgotten", async () => {
  const scene = world("linear-mcp");
  const request = { issue: "ENG-12", body: "Done: 1 of 2" };
  const write = await scene.run("progress", request);
  await record(scene, "progress", write, { id: "c-2" });
  const { entry } = await scene.run("progress", {
    ...request,
    body: "Done: 2 of 2",
  });
  await scene.run("progress", {
    entry,
    result: { ok: false, error: "comment not found" },
  });
  const again = await scene.run("send");
  assert.deepEqual(again.call.arguments, {
    issueId: "ENG-12",
    body: "Done: 2 of 2",
  });
});
