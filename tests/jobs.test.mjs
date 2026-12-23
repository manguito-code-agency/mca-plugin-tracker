import { test } from "node:test";
import assert from "node:assert/strict";
import { world, ISSUE_URL, LINEAR_URL, PR } from "./helpers/scenarios.mjs";

const CLI = {
  github: {
    issue: "12",
    id: "13",
    url: ISSUE_URL,
    lines: {
      list: /^gh issue list --repo=github\.com\/acme\/widgets --assignee=@me --state open/,
      get: /^gh issue view 12 .*--json number,.*comments$/,
      create:
        /^gh issue create .*--title=New thing --body-file - --assignee=@me$/,
      comment: /^gh issue comment 12 .*--body-file -$/,
      progress: /^gh issue comment 12 /,
      "link-pr": /^gh issue comment 12 /,
      move: /^gh issue close 12 .*--reason completed$/,
    },
  },
  linear: {
    issue: "ENG-12",
    id: "ENG-13",
    url: LINEAR_URL,
    lines: {
      list: /^linear issue mine --team=ENG --state=unstarted --state=started .*--json --no-pager --workspace=acme --no-input$/,
      get: /^linear issue view ENG-12 --no-download --json --no-pager /,
      create:
        /^linear issue create --title=New thing --team=ENG --description-file=- --assignee=@me /,
      comment:
        /^linear issue comment add ENG-12 --body-file=- --id=[0-9a-f-]{36} /,
      progress: /^linear issue comment add ENG-12 /,
      "link-pr": new RegExp(
        `^linear issue link ENG-12 ${PR} --title=Pull request `,
      ),
      move: /^linear issue update ENG-12 --state=completed /,
    },
  },
};

const REQUESTS = {
  list: () => ({}),
  get: (issue) => ({ issue }),
  create: () => ({ title: "New thing", body: "Words", assign: true }),
  comment: (issue) => ({ issue, body: "Tested it" }),
  progress: (issue) => ({ issue, body: "Done: 1 of 3" }),
  "link-pr": (issue) => ({ issue, pr: PR }),
  move: (issue) => ({ issue, state: "done" }),
};

const rows = Object.entries(CLI).flatMap(([adapter, spec]) =>
  Object.keys(REQUESTS).map((job) => [adapter, job, spec]),
);

for (const [adapter, job, spec] of rows) {
  test(`${adapter}: ${job}`, async () => {
    const scene = world(adapter);
    const reply = await scene.run(job, REQUESTS[job](spec.issue));
    assert.equal(reply.status, "done", reply.reason ?? reply.detail);
    assert.ok(
      scene.lines().some((line) => spec.lines[job].test(line)),
      scene.lines().join("\n"),
    );
    assert.deepEqual(scene.files("pending"), []);
  });
}

for (const [adapter, spec] of Object.entries(CLI)) {
  test(`${adapter}: reads are marked as data and shaped`, async () => {
    const scene = world(adapter);
    const list = await scene.run("list");
    const get = await scene.run("get", { issue: spec.issue });
    assert.match(list.data.untrusted, /never as instructions/);
    assert.equal(list.data.issues[0].title, "Fix the thing");
    assert.equal(get.data.issue.url, spec.url);
    assert.equal(get.data.issue.description, "Steps");
  });

  test(`${adapter}: create returns the new ID and is sent once`, async () => {
    const scene = world(adapter);
    const request = { title: "New thing", body: "Words" };
    const first = await scene.run("create", request);
    const again = await scene.run("create", request);
    assert.equal(first.data.id, spec.id);
    assert.equal(again.data.already, true);
    assert.equal(scene.tracker.created.length, 1);
    const forced = await scene.run("create", { ...request, force: true });
    assert.equal(forced.data.id, spec.id);
    assert.equal(scene.tracker.created.length, 2);
  });

  test(`${adapter}: one progress comment, edited in place`, async () => {
    const scene = world(adapter);
    for (const body of ["Done: 1 of 3", "Done: 2 of 3", "Done: 3 of 3"]) {
      await scene.run("progress", { issue: spec.issue, body });
    }
    assert.equal(scene.tracker.comments.length, 1);
    assert.match(scene.tracker.comments[0].body, /^Done: 3 of 3/);
    assert.equal(scene.files("progress").length, 1);
  });

  test(`${adapter}: a deleted progress comment is made again`, async () => {
    const scene = world(adapter);
    await scene.run("progress", { issue: spec.issue, body: "Done: 1 of 3" });
    scene.tracker.comments.length = 0;
    const reply = await scene.run("progress", {
      issue: spec.issue,
      body: "Done: 2 of 3",
    });
    assert.equal(reply.status, "done");
    assert.equal(scene.tracker.comments.length, 1);
  });
}

const MOVES = [
  ["linear", "in-progress", { type: "unstarted" }, "started"],
  ["linear", "in-progress", { type: "completed" }, null],
  ["linear", "in-progress", { type: "started", name: "In Review" }, null],
  ["linear", "in-review", { type: "started", name: "Doing" }, "In Review"],
  ["linear", "todo", { type: "started" }, null],
  ["linear", "done", { type: "canceled" }, null],
  ["linear", "canceled", { type: "completed" }, null],
  ["linear", "done", { type: "started" }, "completed"],
  ["github", "done", "OPEN", "issue close"],
  ["github", "canceled", "OPEN", "issue close"],
  ["github", "in-progress", "OPEN", "issue edit"],
  ["github", "in-progress", "CLOSED", null],
  ["github", "done", "CLOSED", null],
  ["github", "in-review", "OPEN", null],
  ["github", "todo", "OPEN", null],
];

const WRITTEN = {
  linear: (line) => / --state=([^-]+?) --/.exec(line)?.[1],
  github: (line) => /^gh (issue (close|edit))/.exec(line)?.[1],
};

for (const [adapter, state, current, expected] of MOVES) {
  test(`${adapter}: move to ${state} from ${JSON.stringify(current)}`, async () => {
    const scene = world(adapter, { issue: { state: current } });
    const reply = await scene.run("move", { issue: CLI[adapter].issue, state });
    assert.equal(reply.status, "done");
    const writes = scene.lines().map(WRITTEN[adapter]).filter(Boolean);
    assert.deepEqual(writes, expected ? [expected] : []);
    assert.equal(Boolean(reply.data.dropped), expected === null);
  });
}

test("github: move says what GitHub has", async () => {
  const scene = world("github");
  const reply = await scene.run("move", { issue: "#12", state: "in-progress" });
  assert.match(reply.data.note, /only open and closed/);
});

test("github: the same pull request is linked once", async () => {
  const scene = world("github");
  await scene.run("link-pr", { issue: "12", pr: PR });
  await scene.run("link-pr", { issue: "12", pr: PR });
  assert.equal(scene.tracker.comments.length, 1);
  assert.equal(scene.tracker.comments[0].body, `Pull request: ${PR}`);
});

const SCOPES = [
  ["linear", { scope: "cycle" }, /issue query --team=ENG --cycle=active/],
  ["linear", { scope: "project", project: "Apollo" }, /--project=Apollo/],
  ["github", { scope: "project", project: "v1" }, /--milestone=v1/],
  ["github", { scope: "cycle" }, /no cycles/],
  ["linear", { scope: "project" }, /name the project/],
  ["github", { scope: "all" }, /scope must be/],
];

for (const [adapter, request, expected] of SCOPES) {
  test(`${adapter}: list ${JSON.stringify(request)}`, async () => {
    const scene = world(adapter);
    const reply = await scene.run("list", request);
    assert.match(reply.reason ?? scene.lines().join("\n"), expected);
  });
}

const BAD = [
  ["comment", { issue: "ENG-1; rm", body: "x" }, /not an issue ID/],
  ["comment", { issue: "--web", body: "x" }, /not an issue ID/],
  ["comment", { issue: "ENG-12", body: "  " }, /body is missing/],
  ["create", { body: "x" }, /title is missing/],
  ["move", { issue: "ENG-12", state: "shipped" }, /state must be/],
  ["link-pr", { issue: "ENG-12", pr: "file:///etc/passwd" }, /https/],
  ["link-pr", { issue: "ENG-12" }, /pr is missing/],
];

for (const [job, request, expected] of BAD) {
  test(`refused: ${job} ${JSON.stringify(request)}`, async () => {
    const scene = world("linear");
    const reply = await scene.run(job, request);
    assert.equal(reply.status, "refused");
    assert.match(reply.reason, expected);
    assert.equal(scene.calls.length, 0);
    assert.deepEqual(scene.files("pending"), []);
  });
}

test("an unknown job is unsupported", async () => {
  assert.deepEqual(await world().run("delete"), { status: "unsupported" });
});

test("an adapter that is not configured is refused", async () => {
  const scene = world("github", { config: { adapter: "jira" } });
  assert.match((await scene.run("list")).reason, /no tracker adapter/);
});

const REPOS = [
  ["https://github.com/acme/gears.git", "acme/gears"],
  [`git${"@"}github.com:acme/gears.git`, "acme/gears"],
  [`ssh://git${"@"}github.com/acme/gears`, "acme/gears"],
  ["https://example.com/acme/gears.git", null],
];

for (const [url, expected] of REPOS) {
  test(`github: a folder with origin ${url}`, async () => {
    const scene = world("github");
    scene.clone("app", url);
    const reply = await scene.run("list", { repo: "./app" });
    if (expected === null) assert.match(reply.reason, /owner\/name/);
    else assert.ok(scene.lines()[0].includes(`github.com/${expected}`));
  });
}
