import { dirname, join, resolve } from "node:path";
import { isInside, readJson } from "./files.mjs";
import { refuse } from "./errors.mjs";

export const REQUEST_LIMIT = 262_144;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const ADAPTER_NAMES = ["github", "linear", "linear-mcp"];

function configFile({ env, homedir, platform }) {
  if (env.MCA_PLUGIN_CONFIG) return env.MCA_PLUGIN_CONFIG;
  if (platform !== "win32") {
    return join(homedir, ".config", "mca", "tracker.json");
  }
  const roaming = env.APPDATA ?? join(homedir, "AppData", "Roaming");
  return join(roaming, "mca", "tracker.json");
}

export const reply = {
  done: (data) => ({ status: "done", data }),
  staged: ({ name, reason, detail, target }, n) => ({
    status: "staged",
    entry: name,
    reason,
    ...(n && { n }),
    ...(target && { target }),
    ...(detail && { detail }),
  }),
  agent: (entry, call, more) => ({ status: "agent", entry, call, ...more }),
  refused: (reason) => ({ status: "refused", reason }),
  unsupported: () => ({ status: "unsupported" }),
};

export function seam(context) {
  const { env } = context;
  if (!env.MCA_WORKSPACE) refuse("MCA_WORKSPACE is not set");
  const workspace = resolve(env.MCA_WORKSPACE);
  const stateDir = resolve(
    workspace,
    env.MCA_PROVIDER_STATE || ".agents/state/tracker",
  );
  if (!isInside(stateDir, workspace)) {
    refuse("MCA_PROVIDER_STATE is outside the workspace");
  }
  const file = configFile(context);
  if (isInside(file, workspace)) {
    refuse("the plugin configuration is inside the workspace");
  }
  return {
    workspace,
    stateDir,
    configDir: dirname(file),
    config: readConfig(file, env),
  };
}

function workspaceAdapter(env) {
  try {
    const { adapter } = JSON.parse(env.MCA_PLUGIN_CHOICES);
    return ADAPTER_NAMES.includes(adapter) ? adapter : undefined;
  } catch {
    return undefined;
  }
}

function readConfig(file, env) {
  const values = readJson(file, 65_536) ?? {};
  const slug = (value) =>
    typeof value === "string" && SLUG.test(value) ? value : "";
  return {
    adapter: workspaceAdapter(env) ?? values.adapter,
    team: slug(values.team),
    workspace: slug(values.workspace),
    mcpTeam: slug(values["mcp-team"]),
  };
}

export async function readInput(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > REQUEST_LIMIT) refuse("the request is too large");
    chunks.push(Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (text === "") return {};
  let value = null;
  try {
    value = JSON.parse(text);
  } catch {
    refuse("the request is not valid JSON");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    refuse("the request is not a JSON object");
  }
  return value;
}
