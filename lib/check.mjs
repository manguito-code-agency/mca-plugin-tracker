import { connect } from "./provide.mjs";
import { Refusal, TrackerError, classify } from "./errors.mjs";
import { detailOf } from "./text.mjs";
import { linearSpawn } from "../adapters/linear.mjs";
import { neutralFolder } from "./files.mjs";

const PROGRAMS = {
  github: {
    name: "GitHub",
    login: "gh auth login",
    install: "https://cli.github.com",
  },
  linear: {
    name: "Linear",
    login: "linear auth login",
    install: "https://github.com/schpet/linear-cli",
  },
};

const IN_THE_APP = [
  "Claude Code: run /mcp and sign in to linear",
  "Antigravity: sign in to linear in its MCP settings",
  "Each agent app needs its own sign-in",
];

const AUTH = {
  github: ["gh", ["auth", "status", "--hostname", "github.com"]],
  linear: ["linear", ["auth", "whoami"]],
};

const NO_ANSWER = /timed? ?out|HTTP 5\d\d|bad gateway/i;

const unreachable = (text) =>
  classify(text).kind === "offline" || NO_ANSWER.test(text);

const cannotReach = (name) =>
  `tracker: could not reach ${name}. Check your connection, then run setup again.`;

async function signInState({ seam, run }) {
  const { adapter, workspace } = seam.config;
  const [program, args] = AUTH[adapter];
  const linear = adapter === "linear";
  const result = await run(
    program,
    linear ? [...args, `--workspace=${workspace}`] : args,
    linear
      ? linearSpawn(seam.configDir)
      : { cwd: neutralFolder(seam.configDir) },
  );
  if (result.status === 0) return "in";
  return unreachable(result.stderr) ? "unreachable" : "out";
}

async function guarded(say, work) {
  try {
    return await work();
  } catch (error) {
    const known = error instanceof Refusal || error instanceof TrackerError;
    if (!known && typeof error.syscall !== "string") throw error;
    say(`tracker: Failed: ${detailOf(known ? error.message : error.code)}`);
    return 1;
  }
}

export function setup(say, options) {
  return guarded(say, async () => {
    const context = connect(options);
    const { adapter } = context.seam.config;
    if (context.adapter.agent) {
      say("tracker: Linear sign-in cannot be checked here. Do this once:");
      for (const line of IN_THE_APP) say(`  ${line}`);
      return 0;
    }
    const { name, login, install } = PROGRAMS[adapter];
    const [program] = AUTH[adapter];
    if (!context.has(program)) {
      const missing =
        context.platform === "win32"
          ? `${program}.exe was not found (a .cmd wrapper does not count)`
          : `${program} is not installed`;
      say(`tracker: ${missing}. Get it here: ${install}`);
      return 1;
    }
    const state = await signInState(context);
    if (state === "in") {
      say(`tracker: signed in to ${name}. Nothing else to do.`);
      return 0;
    }
    say(
      state === "unreachable"
        ? cannotReach(name)
        : `tracker: not signed in to ${name} yet. Run this: ${login}`,
    );
    return 1;
  });
}

export function test(say, options) {
  return guarded(say, async () => {
    const context = connect(options);
    if (context.adapter.agent) {
      say("linear-mcp: try /mca-issues in your harness; nothing runs here.");
      return 0;
    }
    const state = await signInState(context);
    if (state !== "in") {
      say(
        state === "unreachable"
          ? cannotReach(PROGRAMS[context.seam.config.adapter].name)
          : "Not signed in. Run the plugin setup.",
      );
      return 1;
    }
    say("Signed in.");
    if (context.adapter.name === "linear") {
      const { issues } = await context.adapter.list("", { scope: "mine" });
      say(`Read your issues: ${issues.length} open.`);
    }
    return 0;
  });
}
