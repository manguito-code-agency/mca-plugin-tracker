import { EventEmitter } from "node:events";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { provide } from "../../lib/provide.mjs";

export const START = Date.parse("2026-03-02T10:00:00.000Z");
export const REPO = "acme/widgets";

export const CONFIGS = {
  github: { adapter: "github" },
  linear: { adapter: "linear", workspace: "acme", team: "ENG" },
  "linear-mcp": { adapter: "linear-mcp", "mcp-team": "ENG" },
};

function childOf(answer, call) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const close = (status) => {
    if (child.stdout.writableEnded) return;
    child.stdout.end();
    child.stderr.end();
    setImmediate(() => child.emit("close", status));
  };
  child.kill = () => close(null);
  const input = [];
  child.stdin.on("data", (chunk) => input.push(chunk));
  child.stdin.on("end", () => {
    call.input = Buffer.concat(input).toString("utf8");
    const reply = answer(call);
    if (reply.hang) return;
    child.stdout.write(reply.stdout ?? "");
    if (child.stderr.writableEnded) return;
    child.stderr.write(reply.stderr ?? "");
    close(reply.status ?? 0);
  });
  return child;
}

const made = [];
process.on("exit", () => {
  for (const root of made) rmSync(root, { recursive: true, force: true });
});

export function world(adapter = "github", { config, programs } = {}) {
  const root = mkdtempSync(join(tmpdir(), "tracker-"));
  made.push(root);
  const home = join(root, "home");
  const workspace = join(root, "workspace");
  const bin = join(root, "bin");
  const configDir = join(home, ".config", "mca");
  for (const dir of [workspace, bin, configDir]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const name of programs ?? ["gh", "linear"]) {
    writeFileSync(join(bin, name), "");
    chmodSync(join(bin, name), 0o700);
  }
  writeFileSync(
    join(configDir, "tracker.json"),
    JSON.stringify(config ?? CONFIGS[adapter]),
  );
  const calls = [];
  const state = { time: START, answer: () => ({}) };
  const options = {
    env: {
      MCA_WORKSPACE: workspace,
      PATH: bin,
      HOME: home,
      GH_TOKEN: "not-to-be-passed",
      LINEAR_API_KEY: "not-to-be-passed",
    },
    homedir: home,
    platform: "darwin",
    now: () => (state.time += 1),
    sleep: async (ms) => {
      state.time += ms;
    },
    spawn(file, args, spawned) {
      const call = { program: file.split("/").at(-1), file, args, ...spawned };
      calls.push(call);
      return childOf(state.answer, call);
    },
  };
  const folder = (name) => join(workspace, ".agents", "state", "tracker", name);
  return {
    root,
    home,
    workspace,
    bin,
    configDir,
    calls,
    options,
    folder,
    answer(handler) {
      state.answer = handler;
    },
    advance(ms) {
      state.time += ms;
    },
    run: (job, request = {}, extra = {}) =>
      provide(job, { repo: REPO, ...request }, { ...options, ...extra }),
    files: (name) => {
      try {
        return readdirSync(folder(name)).sort();
      } catch {
        return [];
      }
    },
    text: (name, file) => readFileSync(join(folder(name), file), "utf8"),
    lines: () => calls.map((call) => `${call.program} ${call.args.join(" ")}`),
  };
}
