import { createHash } from "node:crypto";
import { join } from "node:path";
import { TrackerError, classify, refuse } from "../lib/errors.mjs";
import { neutralFolder, writeWhole } from "../lib/files.mjs";
import { parseJson } from "../lib/run.mjs";
import {
  LIST_LIMIT,
  MATCH_LIMIT,
  commentShape,
  findIssue,
  fullIssue,
  items,
  listShape,
} from "../lib/shapes.mjs";
import { oneLine } from "../lib/text.mjs";

export const LINEAR_STATES = {
  todo: "unstarted",
  "in-progress": "started",
  "in-review": "In Review",
  done: "completed",
  canceled: "canceled",
};

const CREATED =
  /^(https:\/\/linear\.app\/[A-Za-z0-9_-]+\/issue\/([A-Z][A-Z0-9]*-\d+)\S*)$/gm;

export const linearId = (raw) =>
  /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/.test(raw) ? raw.toUpperCase() : null;

export function commentUuid(seed) {
  const hex = createHash("sha256").update(seed).digest("hex");
  const variant = "89ab"[Number.parseInt(hex[16], 16) % 4];
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

function failure({ status, stderr }) {
  const found = classify(stderr);
  const maybeSent = /may (already|have)/i.test(stderr);
  const make = (kind, uncertain = maybeSent) =>
    new TrackerError(kind, stderr || `linear exit ${status}`, { uncertain });
  if (status === 4) {
    return make(found.kind === "permission" ? "permission" : "signed-out");
  }
  if (status === 3) return make("not-found");
  if (status === 6) return make("permission");
  if (status === 2) return make("provider-error");
  return make(found.kind, maybeSent || found.uncertain);
}

export function shieldedFolder(configDir) {
  const cwd = neutralFolder(configDir);
  writeWhole(join(cwd, "linear.toml"), "");
  return cwd;
}

export const linearSpawn = (configDir) => ({
  cwd: shieldedFolder(configDir),
  env: { LINEAR_IGNORE_ENV_FILE: "1", NO_COLOR: "1" },
});

const REPO = /^(?:\.\/)?(?!.*\.\.)[A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)*$/;

export function informed(raw) {
  const repo = oneLine(raw, 200);
  return REPO.test(repo) ? repo : "";
}

export function linearAdapter({ run, seam }) {
  const { team, workspace } = seam.config;
  if (!team || !workspace) {
    refuse(
      "the Linear team or workspace is not set; run mca plugin update tracker --plugin-config tracker.team=<team> --plugin-config tracker.workspace=<workspace>",
    );
  }

  async function linear(args, input) {
    const result = await run(
      "linear",
      [...args, `--workspace=${workspace}`, "--no-input"],
      { ...linearSpawn(seam.configDir), input },
    );
    if (result.status === 0) return result.stdout;
    throw failure(result);
  }

  const json = async (args) =>
    parseJson(await linear([...args, "--json", "--no-pager"]));

  const query = (filter) =>
    json(["issue", "query", `--team=${team}`, ...filter]);

  const here = `${workspace}/${team}`;

  const comments = async (id) =>
    items(await json(["issue", "comment", "list", id, "--limit=all"])).map(
      (item) => commentShape(item, MATCH_LIMIT),
    );

  async function assignMe(repo, id) {
    await linear(["issue", "update", id, "--assignee=@me"]);
  }

  const adapter = {
    name: "linear",
    targetNow: here,
    assign: assignMe,
    place: (raw) => ({ repo: informed(raw), target: here }),

    locate(entry, context) {
      const [space, key] = (entry.target || here).split("/");
      const other = `${space}/${key}` !== here;
      return {
        adapter: other
          ? context.adapterFor({ workspace: space, team: key ?? "" })
          : adapter,
        repo: entry.repo,
        target: `${space}/${key}`,
      };
    },

    mayEdit: () => true,

    display: (id) => id,
    issueId: linearId,
    slug: (repo, id) => id,
    chooseId: commentUuid,

    async list(repo, { scope, project }) {
      const limit = `--limit=${LIST_LIMIT}`;
      if (scope === "cycle") {
        return listShape(await query(["--cycle=active", limit]));
      }
      if (scope === "project") {
        const name = project || refuse("name the project in project");
        return listShape(await query([`--project=${name}`, limit]));
      }
      const states = ["--state=unstarted", "--state=started"];
      return listShape(
        await json(["issue", "mine", `--team=${team}`, ...states, limit]),
      );
    },

    async get(repo, id, { withComments = true } = {}) {
      const args = ["issue", "view", id, "--no-download"];
      return fullIssue(
        await json(withComments ? args : [...args, "--no-comments"]),
      );
    },

    comments: (repo, id) => comments(id),

    async addComment(repo, id, body, commentId) {
      const args = ["issue", "comment", "add", id, "--body-file=-"];
      const out = await linear([...args, `--id=${commentId}`], body);
      const url = /^(https:\/\/linear\.app\/\S+)$/m.exec(out)?.[1] ?? "";
      return { id: commentId, url };
    },

    async updateComment(repo, commentId, body) {
      const args = ["issue", "comment", "update", commentId, "--body-file=-"];
      const out = await linear(args, body);
      const url = /^(https:\/\/linear\.app\/\S+)$/m.exec(out)?.[1] ?? "";
      return { id: commentId, url };
    },

    async create(repo, { title, body, assign }) {
      const args = ["issue", "create", `--title=${title}`, `--team=${team}`];
      if (body) args.push("--description-file=-");
      if (assign) args.push("--assignee=@me");
      const out = await linear(args, body);
      const match = [...out.matchAll(CREATED)].at(-1);
      if (match === undefined) {
        throw new TrackerError("provider-error", "linear printed no issue", {
          uncertain: true,
        });
      }
      return { id: match[2], url: match[1] };
    },

    async findCreated(repo, wanted) {
      const found = findIssue(
        await query([`--search=${wanted.title}`, "--limit=20"]),
        wanted,
      );
      return found ? { id: found.identifier, url: found.url } : null;
    },

    async link(repo, id, pr, title) {
      await linear(["issue", "link", id, pr, `--title=${title}`]);
      return { url: "" };
    },

    async setState(repo, id, state, { assign }) {
      const args = ["issue", "update", id, `--state=${LINEAR_STATES[state]}`];
      await linear(assign ? [...args, "--assignee=@me"] : args);
      return {};
    },
  };
  return adapter;
}
