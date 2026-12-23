import { classify, refuse } from "./errors.mjs";
import { readReply } from "./jobs.mjs";
import { reply } from "./kit.mjs";
import { detailOf, oneLine, visible } from "./text.mjs";

const SCOPES = ["mine", "cycle", "project"];

function queryOf(request) {
  const scope = request.scope ?? "mine";
  if (!SCOPES.includes(scope)) {
    refuse(`scope must be one of ${SCOPES.join(", ")}`);
  }
  return { scope, project: oneLine(request.project, 120) };
}

const issueOf = (request, adapter) =>
  adapter.issueId(oneLine(request.issue, 40)) ??
  refuse("issue is not an issue ID of this tracker");

const listReply = (listed) => readReply(visible(listed));

function open(store, readNote, note, call) {
  store.keepNote(readNote, note);
  return reply.agent(readNote, call);
}

const START = {
  list(request, { adapter, store }) {
    const call = adapter.listCall(queryOf(request));
    return open(store, "read-list", { job: "list" }, call);
  },
  get(request, { adapter, store }) {
    const id = issueOf(request, adapter);
    const call = adapter.issueCall(id);
    return open(store, `read-get-${id}`, { job: "get", id }, call);
  },
};

const CLI = {
  async list(request, { adapter }) {
    const { repo, target } = adapter.place(request.repo);
    const listed = await adapter.list(repo, queryOf(request));
    return listReply({ target, ...listed });
  },
  async get(request, { adapter }) {
    const { repo, target } = adapter.place(request.repo);
    const issue = await adapter.get(repo, issueOf(request, adapter));
    return listReply({ target, issue });
  },
};

export function read(job, request, context) {
  return (context.adapter.agent ? START : CLI)[job](request, context);
}

export function resumeRead(job, request, { adapter, store }) {
  const name = request.entry ?? request.result.entry;
  const note = typeof name === "string" ? store.note(name) : null;
  const asked = oneLine(request.issue, 40).toUpperCase();
  if (note?.job !== job || (asked && note.id && asked !== note.id)) {
    const names = store.openNotes().join(", ") || "none";
    refuse(`send back the entry of the call; open reads: ${names}`);
  }
  const { result } = request;
  if (result.ok !== true) {
    store.dropNote(name);
    throw classify(detailOf(result.error ?? "the tool call failed"));
  }
  if (job === "list") {
    store.dropNote(name);
    return listReply(adapter.readList(result.response));
  }
  if (note.issue === undefined) {
    const issue = adapter.readIssue(result.response);
    return open(store, name, { ...note, issue }, adapter.commentsCall(note.id));
  }
  const read = adapter.readComments(result.response);
  store.dropNote(name);
  return listReply({ issue: { ...note.issue, ...read } });
}
