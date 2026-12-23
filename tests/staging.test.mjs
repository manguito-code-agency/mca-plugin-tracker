import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { world, PR } from "./helpers/scenarios.mjs";

const OFFLINE = { status: 1, stderr: "error connecting to api.github.com" };

async function offline(scene, writes) {
  scene.answer(() => OFFLINE);
  for (const [job, request] of writes) await scene.run(job, request);
  scene.answer(scene.fake.answer);
}

const comment = (body) => ["comment", { issue: "12", body }];
const move = (state) => ["move", { issue: "12", state }];

const MERGES = [
  ["two comments", [comment("one"), comment("two")], 1, /one\n\n---\n\ntwo/],
  [
    "two progress updates",
    [
      ["progress", { issue: "12", body: "Done: 1 of 3" }],
      ["progress", { issue: "12", body: "Done: 2 of 3" }],
    ],
    1,
    /---\nDone: 2 of 3\n$/,
  ],
  ["two moves", [move("done"), move("in-progress")], 1, /---\ndone\n$/],
  [
    "the same create twice",
    [
      ["create", { title: "New" }],
      ["create", { title: "New" }],
    ],
    1,
    /^title: New$/m,
  ],
  [
    "comments on two issues",
    [comment("one"), ["comment", { issue: "13", body: "two" }]],
    2,
    /one/,
  ],
];

for (const [name, writes, count, text] of MERGES) {
  test(`staging merges ${name}`, async () => {
    const scene = world("github");
    await offline(scene, writes);
    const files = scene.files("pending");
    assert.equal(files.length, count);
    assert.match(scene.text("pending", files[0]), text);
  });
}

test("pending lists the entries, numbered, with reasons", async () => {
  const scene = world("github");
  await offline(scene, [comment("Kept words")]);
  scene.answer(() => ({ status: 4 }));
  await scene.run("create", { title: "New one" });
  const { data } = await scene.run("pending");
  assert.equal(data.count, 2);
  assert.deepEqual(
    data.entries.map((e) => [e.n, e.job, e.reason, e.needsOwner, e.text]),
    [
      [1, "create", "signed-out", true, "New one"],
      [2, "comment", "offline", false, "Kept words"],
    ],
  );
});

test("send delivers in order and records what was sent", async () => {
  const scene = world("github");
  await offline(scene, [
    move("done"),
    comment("Kept"),
    ["create", { title: "New", pr: PR }],
    ["link-pr", { issue: "12", pr: PR }],
  ]);
  const { data } = await scene.run("send");
  assert.deepEqual(
    data.sent.map((item) => item.job),
    ["create", "link-pr", "comment", "move"],
  );
  assert.deepEqual([data.sent[0].id, data.sent[0].pr], ["13", PR]);
  assert.deepEqual(scene.files("pending"), []);
  const [done] = scene.files("done").filter((file) => file.includes("create"));
  assert.match(scene.text("done", done), /^sent: 2026-03-02T/m);
  assert.match(scene.text("done", done), /^link: https:.*issues\/13$/m);
});

test("send with a number sends only that entry", async () => {
  const scene = world("github");
  await offline(scene, [comment("one"), move("done")]);
  const { data } = await scene.run("send", { n: 2 });
  assert.deepEqual(
    data.sent.map((item) => item.job),
    ["move"],
  );
  assert.equal(data.waiting.length, 1);
  assert.match((await scene.run("send", { n: 9 })).reason, /no staged entry/);
});

test("send stops after the first offline answer", async () => {
  const scene = world("github");
  await offline(scene, [comment("one"), move("done")]);
  scene.calls.length = 0;
  scene.answer(() => OFFLINE);
  const { data } = await scene.run("send");
  assert.equal(scene.calls.length, 1);
  assert.equal(data.waiting.length, 2);
  assert.match(scene.text("pending", scene.files("pending")[0]), /^tries: /m);
});

test("send never moves an issue backwards", async () => {
  const scene = world("github");
  await offline(scene, [move("in-progress")]);
  scene.tracker.state = "CLOSED";
  scene.calls.length = 0;
  const { data } = await scene.run("send");
  assert.match(data.sent[0].dropped, /already at or past/);
  assert.ok(scene.lines().every((line) => line.startsWith("gh issue view")));
});

const CRASHES = [
  ["github", "comment", { issue: "12", body: "Once" }, "comments"],
  ["github", "create", { title: "Once" }, "created"],
  ["github", "progress", { issue: "12", body: "Once" }, "comments"],
  ["github", "link-pr", { issue: "12", pr: PR }, "comments"],
  ["linear", "comment", { issue: "ENG-12", body: "Once" }, "comments"],
  ["linear", "create", { title: "Once" }, "created"],
  ["linear", "progress", { issue: "ENG-12", body: "Once" }, "comments"],
];

for (const [adapter, job, request, list] of CRASHES) {
  test(`${adapter}: a crash after ${job} and before the record`, async () => {
    const scene = world(adapter);
    scene.answer((call) => {
      const reply = scene.fake.answer(call);
      return scene.tracker[list].length > 0
        ? { status: 1, stderr: "lost" }
        : reply;
    });
    await scene.run(job, request);
    assert.equal(scene.tracker[list].length, 1);
    assert.equal(scene.files("pending").length, 1);
    scene.answer(scene.fake.answer);
    const { data } = await scene.run("send");
    assert.equal(data.sent.length, 1);
    assert.equal(scene.tracker[list].length, 1);
    assert.deepEqual(scene.files("pending"), []);
  });
}

test("an entry written by the kit after a crash is sent once", async () => {
  const scene = world("github");
  const folder = scene.folder("pending");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "2026-03-02-12-comment-1.md"),
    "---\njob: comment\nissue: 12\nrepo: acme/widgets\nreason: provider-error\ntries: 0\n---\nFrom the kit\n",
  );
  const held = await scene.run("send");
  assert.equal(held.data.needsOwner.length, 1);
  assert.deepEqual(scene.tracker.comments, []);
  const { data } = await scene.approve("2026-03-02-12-comment-1.md");
  assert.equal(data.sent.length, 1);
  assert.equal(scene.tracker.comments[0].body, "From the kit");
});

test("two sends at once deliver each entry once", async () => {
  const scene = world("github");
  await offline(scene, [comment("Only once")]);
  const replies = await Promise.all([scene.run("send"), scene.run("send")]);
  assert.equal(scene.tracker.comments.length, 1);
  assert.equal(
    replies.reduce((sum, reply) => sum + reply.data.sent.length, 0),
    1,
  );
});

test("a write during a long send is staged, not lost", async () => {
  const scene = world("github");
  scene.hold();
  const reply = await scene.run("comment", { issue: "12", body: "later" });
  assert.equal(reply.status, "staged");
  assert.equal(scene.files("pending").length, 1);
  assert.deepEqual((await scene.run("send")).data, { busy: true, sent: [] });
});

test("a lock left by a dead process is taken over", async () => {
  const scene = world("github");
  scene.hold();
  scene.advance(60_000);
  const reply = await scene.run("comment", { issue: "12", body: "x" });
  assert.equal(reply.status, "done");
});

for (const part of [".agents", ".agents/state/tracker/pending"]) {
  test(`a link at ${part} is not followed`, async () => {
    const scene = world("github");
    const path = join(scene.workspace, part);
    mkdirSync(join(path, ".."), { recursive: true });
    symlinkSync(scene.home, path);
    const reply = await scene.run("comment", { issue: "12", body: "x" });
    assert.equal(reply.status, "refused");
    assert.match(reply.reason, /link or not a folder/);
  });
}

test("odd files in the staging area are left alone", async () => {
  const scene = world("github");
  const folder = scene.folder("pending");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, ".hidden.md"), "---\njob: comment\n---\nx\n");
  writeFileSync(join(folder, "notes.txt"), "x");
  writeFileSync(join(folder, "2026-03-02-1-bad-1.md"), "no front matter");
  writeFileSync(
    join(folder, "2026-03-02-12-comment-9.md"),
    `---\njob: comment\n---\n${"x".repeat(400_000)}`,
  );
  symlinkSync(
    join(scene.configDir, "tracker.json"),
    join(folder, "2026-03-02-1-comment-1.md"),
  );
  assert.equal((await scene.run("pending")).data.count, 0);
});

function kitEntry(scene, job, head, body) {
  const folder = scene.folder("pending");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `2026-03-02-12-${job}-1.md`),
    `---\njob: ${job}\n${head}\nreason: provider-error\n---\n${body}\n`,
  );
}

const KIT_ENTRIES = [
  ["create", "issue: new\nrepo: ./app", "A title\n\nMore words", 1, 0],
  ["create", "issue: new\nrepo: app", "A title", 0, 0],
  ["comment", "issue: --web\nrepo: acme/widgets", "x", 0, 1],
  ["comment", "issue: 12\nrepo: nowhere", "x", 0, 0],
  ["move", "issue: 12\nrepo: acme/widgets", "shipped", 0, 1],
  ["link-pr", "issue: 12\nrepo: acme/widgets", "Pull request", 0, 1],
];

for (const [job, head, body, sent, unreadable] of KIT_ENTRIES) {
  test(`a ${job} entry from the kit: ${head.replace("\n", ", ")}`, async () => {
    const scene = world("github");
    scene.clone("app", "https://github.com/acme/widgets.git");
    kitEntry(scene, job, head, body);
    const entry = `2026-03-02-12-${job}-1.md`;
    const { data } = unreadable
      ? await scene.run("send")
      : await scene.approve(entry);
    assert.equal(data.sent.length, sent);
    assert.equal(data.unreadable.length, unreadable);
    assert.equal(data.needsOwner.length, 1 - sent - unreadable);
    if (!sent) assert.ok(scene.lines().every((line) => !/--web/.test(line)));
  });
}

test("a forced create staged offline is not dropped as a repeat", async () => {
  const scene = world("github");
  await scene.run("create", { title: "Twice" });
  await offline(scene, [["create", { title: "Twice", force: true }]]);
  const { data } = await scene.run("send");
  assert.equal(data.sent.length, 1);
});
