import { join } from "node:path";
import { TrackerError, classify, refuse } from "../lib/errors.mjs";
import { isInside, lstat, neutralFolder, readSmall } from "../lib/files.mjs";
import { marked } from "../lib/deliver.mjs";
import { parseJson } from "../lib/run.mjs";
import {
  LIST_LIMIT,
  MATCH_LIMIT,
  commentShape,
  findComment,
  findIssue,
  fullIssue,
  items,
  listShape,
  sameText,
} from "../lib/shapes.mjs";
import { oneLine } from "../lib/text.mjs";

const PART = "(?!\\.{1,2}(?:/|$))[A-Za-z0-9._-]{1,100}";
const NAME = new RegExp(`^(?:github\\.com/)?(${PART})/(${PART})$`);
const REMOTE = new RegExp(
  `^(?:https://(?:[^@/]+@)?github\\.com/|git@github\\.com:|ssh://git@github\\.com/)(${PART})/(${PART}?)(?:\\.git)?/?$`,
);
const PROGRESS_MARK = "<!-- mca:progress -->";
const CLOSE_REASON = { done: "completed", canceled: "not planned" };
const FIELDS = "number,title,state,stateReason,url,body,assignees,labels";

function originOf(workspace, folder) {
  const dir = join(workspace, folder);
  if (!isInside(dir, workspace) || !lstat(join(dir, ".git"))) return null;
  const config = readSmall(join(dir, ".git", "config")) ?? "";
  const section = /\[remote "origin"\]([^[]*)/.exec(config)?.[1] ?? "";
  const url = /^\s*url\s*=\s*(\S+)\s*$/m.exec(section)?.[1] ?? "";
  const match = REMOTE.exec(url);
  return { name: match ? `${match[1]}/${match[2]}` : "" };
}

function folderOf(workspace, text) {
  const dir = join(workspace, text);
  if (!isInside(dir, workspace)) return null;
  const stat = lstat(dir);
  if (!stat?.isDirectory() && !stat?.isSymbolicLink()) return null;
  return originOf(workspace, text) ?? { name: "" };
}

function fromFolder(workspace, folder) {
  return (
    originOf(workspace, folder)?.name ||
    refuse(`./${folder} has no github.com origin; write owner/name`)
  );
}

export function repoName(workspace, text) {
  if (text === "") return fromFolder(workspace, ".");
  if (text.startsWith("./")) return fromFolder(workspace, text.slice(2));
  const named = NAME.exec(text);
  const name = named ? `${named[1]}/${named[2]}` : "";
  if (name && text.startsWith("github.com/")) return name;
  const folder = folderOf(workspace, text);
  if (folder && (!name || folder.name.toLowerCase() !== name.toLowerCase())) {
    const local = `./${text} for the folder (${folder.name || "no github.com origin"})`;
    const remote = name ? `github.com/${name}` : "owner/name";
    refuse(`repo ${text} is ambiguous: write ${local} or ${remote} for GitHub`);
  }
  return name || refuse("write repo as owner/name, or ./folder for a folder");
}

export function githubAdapter({ run, seam }) {
  const env = {
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    NO_COLOR: "1",
  };

  async function gh(args, input) {
    const cwd = neutralFolder(seam.configDir);
    const result = await run("gh", args, { cwd, env, input });
    if (result.status === 0) return result.stdout;
    if (result.status === 4) {
      throw new TrackerError("signed-out", "gh is not signed in");
    }
    throw classify(result.stderr);
  }

  const at = (repo) => `--repo=github.com/${repo}`;
  const json = async (args) => parseJson(await gh(args));

  const view = (repo, id, fields) =>
    json(["issue", "view", id, at(repo), "--json", fields]);

  async function comments(repo, id) {
    const raw = await view(repo, id, "comments");
    return items(raw?.comments).map((item) => ({
      ...commentShape(item, MATCH_LIMIT),
      id: /#issuecomment-(\d+)$/.exec(item?.url ?? "")?.[1] ?? "",
    }));
  }

  function commentFrom(url) {
    const match = /(https:\/\/github\.com\/\S+#issuecomment-(\d+))/.exec(url);
    if (match === null) {
      throw new TrackerError(
        "provider-error",
        "gh printed no comment address",
        {
          uncertain: true,
        },
      );
    }
    return { url: match[1], id: match[2] };
  }

  async function addComment(repo, id, body) {
    const args = ["issue", "comment", id, at(repo), "--body-file", "-"];
    return commentFrom(await gh(args, body));
  }

  async function updateComment(repo, commentId, body) {
    if (!/^\d{1,20}$/.test(commentId)) {
      throw new TrackerError("not-found", "no such comment");
    }
    const path = `repos/${repo}/issues/comments/${commentId}`;
    const args = ["api", "--hostname", "github.com", "--method", "PATCH"];
    const out = await gh(
      [...args, path, "--input", "-"],
      JSON.stringify({ body }),
    );
    return { id: commentId, url: parseJson(out)?.html_url ?? "" };
  }

  async function assignMe(repo, id) {
    await gh(["issue", "edit", id, at(repo), "--add-assignee", "@me"]);
  }

  const ownMarked = async (repo, id) =>
    (await comments(repo, id)).filter(
      (item) => item.mine === true && marked(item.body, PROGRESS_MARK),
    );

  const place = (name) => ({ repo: name, target: name });

  const adapter = {
    name: "github",
    assign: assignMe,
    place: (raw) => place(repoName(seam.workspace, oneLine(raw, 200))),

    locate(entry) {
      const named = NAME.exec(entry.target);
      const where = named
        ? place(`${named[1]}/${named[2]}`)
        : adapter.place(entry.target || entry.repo);
      return { adapter, ...where };
    },

    async mayEdit(repo, id, commentId) {
      const own = await ownMarked(repo, id);
      return own.some((item) => item.id === commentId);
    },

    async sentProgress(repo, id, body) {
      const own = await ownMarked(repo, id);
      return own.find((item) => sameText(item.body, body))?.id ?? "";
    },

    display: (id) => `#${id}`,
    issueId: (raw) => /^#?([1-9]\d{0,8})$/.exec(raw)?.[1] ?? null,
    slug: (repo, id) => `${repo.replace("/", ".")}.${id}`,
    comments,
    addComment,
    updateComment,
    progressMark: PROGRESS_MARK,

    async list(repo, { scope, project }) {
      if (scope === "cycle") {
        refuse("GitHub Issues has no cycles");
      }
      const filter =
        scope === "project"
          ? [
              `--milestone=${project || refuse("name the milestone in project")}`,
            ]
          : ["--assignee=@me"];
      return listShape(
        await json([
          "issue",
          "list",
          at(repo),
          ...filter,
          "--state",
          "open",
          "--limit",
          String(LIST_LIMIT),
          "--json",
          "number,title,state,url,assignees",
        ]),
      );
    },

    async get(repo, id, { withComments = true } = {}) {
      const fields = withComments ? `${FIELDS},comments` : FIELDS;
      const raw = await view(repo, id, fields);
      const closed = String(raw?.state).toUpperCase() === "CLOSED";
      return {
        ...fullIssue(raw),
        stateKind: closed ? "completed" : "unstarted",
      };
    },

    async create(repo, { title, body, assign }) {
      const args = ["issue", "create", at(repo), `--title=${title}`];
      const out = await gh(
        [...args, "--body-file", "-", ...(assign ? ["--assignee=@me"] : [])],
        body,
      );
      const match = /(https:\/\/github\.com\/\S+\/issues\/(\d+))\s*$/.exec(out);
      if (match === null) {
        throw new TrackerError(
          "provider-error",
          "gh printed no issue address",
          {
            uncertain: true,
          },
        );
      }
      return { id: match[2], url: match[1] };
    },

    async findCreated(repo, wanted) {
      const args = [
        "issue",
        "list",
        at(repo),
        "--author=@me",
        "--state",
        "all",
      ];
      const found = findIssue(
        await json([
          ...args,
          "--limit",
          "30",
          "--json",
          "number,title,url,createdAt",
        ]),
        wanted,
      );
      return found ? { id: String(found.number), url: found.url } : null;
    },

    async link(repo, id, pr) {
      const body = `Pull request: ${pr}`;
      const seen = findComment(await comments(repo, id), { body, created: "" });
      return seen ?? addComment(repo, id, body);
    },

    async setState(repo, id, state, { assign }) {
      if (CLOSE_REASON[state]) {
        const reason = CLOSE_REASON[state];
        await gh(["issue", "close", id, at(repo), "--reason", reason]);
        return { note: `closed as ${reason}` };
      }
      if (state === "in-progress" || assign) {
        await assignMe(repo, id);
        return {
          note: "GitHub Issues has only open and closed; assigned to you",
        };
      }
      return { dropped: `GitHub Issues has no ${state} state` };
    },
  };
  return adapter;
}
