import { PAST } from "../lib/deliver.mjs";
import { TrackerError, refuse } from "../lib/errors.mjs";
import {
  COMMENT_LIMIT,
  LIST_LIMIT,
  MATCH_LIMIT,
  commentShape,
  findComment,
  findIssue,
  fullIssue,
  issueShape,
  items,
  listShape,
  shownComment,
} from "../lib/shapes.mjs";
import { rankOf, TARGETS } from "../lib/states.mjs";
import { webAddress } from "../lib/text.mjs";
import { LINEAR_STATES, informed, linearId } from "./linear.mjs";

export const CONNECTOR = "linear";

const call = (tool, args) => ({
  connector: CONNECTOR,
  tool,
  arguments: args,
});

export function unwrap(response) {
  const blocks = response?.content ?? response;
  const text = Array.isArray(blocks)
    ? blocks.find((block) => typeof block?.text === "string")?.text
    : blocks;
  if (typeof text !== "string") return response;
  try {
    return JSON.parse(text);
  } catch {
    throw new TrackerError("provider-error", "the tool answer is not JSON", {
      uncertain: true,
    });
  }
}

function idOf(raw) {
  const value = raw?.identifier ?? raw?.id;
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value)
    ? value
    : null;
}

export function mcpAdapter({ seam }) {
  const team = () =>
    seam.config.mcpTeam ||
    refuse(
      "the Linear team is not set; run mca plugin update tracker --plugin-config tracker.mcp-team=<team>",
    );

  const commentsCall = (issue) => call("list_comments", { issueId: issue });
  const issueCall = (issue) => call("get_issue", { id: issue });

  const here = seam.config.mcpTeam;

  const adapter = {
    name: "linear-mcp",
    agent: true,
    targetNow: here,
    place: (raw) => ({ repo: informed(raw), target: here }),

    locate(entry, context) {
      const target = entry.target || here;
      return {
        adapter:
          target === here ? adapter : context.adapterFor({ mcpTeam: target }),
        repo: entry.repo,
        target,
      };
    },

    display: (id) => id,
    issueId: linearId,
    slug: (repo, id) => id,

    listCall({ scope, project }) {
      const base = { team: team(), limit: LIST_LIMIT };
      if (scope === "cycle")
        return call("list_issues", { ...base, cycle: "current" });
      if (scope === "project") {
        const name = project || refuse("name the project in project");
        return call("list_issues", { ...base, project: name });
      }
      return call("list_issues", { ...base, assignee: "me" });
    },
    readList(response) {
      const all = items(unwrap(response));
      const open = all.filter((raw) => rankOf(issueShape(raw)) !== 4);
      return {
        ...listShape(open),
        ...(all.length >= LIST_LIMIT && { truncated: true }),
      };
    },

    issueCall,
    commentsCall,
    readIssue: (response) => fullIssue(unwrap(response), []),
    readComments(response) {
      const all = items(unwrap(response));
      return {
        comments: all.slice(-COMMENT_LIMIT).map(shownComment),
        ...(all.length >= COMMENT_LIMIT && { truncated: true }),
      };
    },

    firstStep: (entry) => (entry.job === "move" ? "read" : "write"),

    probes: (entry) => ["create", "comment", "progress"].includes(entry.job),

    stepCall(entry, step, commentId) {
      const { issue, body } = entry;
      if (step === "probe") {
        return entry.job === "create"
          ? call("list_issues", { team: team(), query: entry.title })
          : commentsCall(issue);
      }
      if (step === "read") return issueCall(issue);
      if (step === "assign") {
        return call("save_issue", { id: issue, assignee: "me" });
      }
      if (entry.job === "create") {
        return call("save_issue", {
          title: entry.title,
          team: team(),
          description: body,
          ...(entry.assign && { assignee: "me" }),
        });
      }
      if (entry.job === "move") {
        return call("save_issue", {
          id: issue,
          state: LINEAR_STATES[body],
          ...(entry.assign && { assignee: "me" }),
        });
      }
      if (entry.job === "link-pr") {
        const links = [{ url: webAddress(entry.pr), title: body }];
        return call("save_issue", { id: issue, links });
      }
      const where = commentId ? { id: commentId } : { issueId: issue };
      return call("save_comment", { ...where, body });
    },

    applyStep(entry, step, response) {
      const data = unwrap(response);
      if (step === "assign") {
        return { sent: {}, note: "assigned to you" };
      }
      if (step === "read") {
        const current = rankOf(fullIssue(data, []));
        if (current === null) {
          return { dropped: "the current state is unknown, not moved" };
        }
        if (current < TARGETS[entry.body]) return { next: "write" };
        return entry.assign && current < 4
          ? { next: "assign" }
          : { dropped: PAST };
      }
      if (step === "probe") {
        if (entry.job === "create") {
          const found = findIssue(data, entry);
          return found
            ? { sent: { id: idOf(found), url: found.url } }
            : { next: "write" };
        }
        const comments = items(data).map((item) =>
          commentShape(item, MATCH_LIMIT),
        );
        const progress = entry.job === "progress";
        const same = findComment(comments, entry);
        if (!same) return { next: "write" };
        return {
          sent: { url: same.url, ...(!progress && { commentId: same.id }) },
        };
      }
      const id = idOf(data);
      if (entry.job === "create" && !id) {
        throw new TrackerError("provider-error", "the answer names no issue", {
          uncertain: true,
        });
      }
      const url = webAddress(data?.url);
      const comment = entry.job === "comment" || entry.job === "progress";
      return { sent: comment ? { commentId: id, url } : { id, url } };
    },
  };
  return adapter;
}
