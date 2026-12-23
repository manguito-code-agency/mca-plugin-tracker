import { connect } from "./provide.mjs";
import { Refusal, TrackerError } from "./errors.mjs";
import { detailOf } from "./text.mjs";
import { linearSpawn } from "../adapters/linear.mjs";
import { neutralFolder } from "./files.mjs";

export const SIGN_IN = {
  github: ["gh auth login", "gh auth status"],
  linear: ["linear auth login", "linear auth login --oauth"],
  "linear-mcp": [
    "Claude Code: run /mcp and sign in to linear",
    "Antigravity: sign in to linear in its MCP settings",
    "Every harness needs its own sign-in",
  ],
};

const AUTH = {
  github: ["gh", ["auth", "status", "--hostname", "github.com"]],
  linear: ["linear", ["auth", "whoami"]],
};

async function signedIn({ seam, run }) {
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
  return result.status === 0;
}

async function guarded(say, work) {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Refusal || error instanceof TrackerError)) {
      throw error;
    }
    say(`Failed: ${detailOf(error.message)}`);
    return 1;
  }
}

export function setup(say, options) {
  return guarded(say, async () => {
    const context = connect(options);
    const { adapter } = context.seam.config;
    say(`Tracker adapter: ${adapter}`);
    say("Sign in yourself; the plugin never sees or stores a token:");
    for (const line of SIGN_IN[adapter]) say(`  ${line}`);
    if (context.adapter.agent) {
      say("The sign-in lives in the harness, so it cannot be checked here.");
      return 0;
    }
    const ok = await signedIn(context);
    say(ok ? "Signed in." : "Not signed in yet.");
    return ok ? 0 : 1;
  });
}

export function test(say, options) {
  return guarded(say, async () => {
    const context = connect(options);
    if (context.adapter.agent) {
      say("linear-mcp: try /mca-issues in your harness; nothing runs here.");
      return 0;
    }
    if (!(await signedIn(context))) {
      say("Not signed in. Run the plugin setup.");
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
