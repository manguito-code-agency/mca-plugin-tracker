import { BODY_LIMIT } from "./entry.mjs";
import { clean, oneLine, webAddress } from "./text.mjs";

export const LIST_LIMIT = 50;
export const COMMENT_LIMIT = 50;
export const MATCH_LIMIT = BODY_LIMIT + 200;

export function items(value) {
  if (Array.isArray(value)) return value;
  const inner = value?.nodes ?? value?.issues ?? value?.comments;
  return inner === undefined ? [] : items(inner);
}

const person = (value) =>
  oneLine(
    typeof value === "string"
      ? value
      : (value?.displayName ?? value?.login ?? value?.name ?? ""),
    80,
  );

export function issueShape(raw) {
  const state = raw?.state ?? raw?.status;
  return {
    id: oneLine(raw?.identifier ?? raw?.number ?? raw?.id ?? "", 40),
    title: oneLine(raw?.title, 256),
    state: oneLine(typeof state === "string" ? state : state?.name, 60),
    stateKind: oneLine(state?.type ?? raw?.statusType ?? "", 20),
    assignee: person(raw?.assignee ?? items(raw?.assignees)[0]),
    url: webAddress(raw?.url),
    labels: items(raw?.labels)
      .slice(0, 20)
      .map((label) => oneLine(label?.name ?? label, 60)),
  };
}

export function commentShape(raw, max = 4000) {
  return {
    id: oneLine(raw?.id, 64),
    author: person(raw?.user ?? raw?.author),
    created: oneLine(raw?.createdAt, 40),
    body: clean(raw?.body, max),
    url: webAddress(raw?.url),
    mine: raw?.viewerDidAuthor,
  };
}

export function shownComment(raw) {
  const { id, author, created, body, url } = commentShape(raw);
  return { id, author, created, body, url };
}

export function fullIssue(raw, comments = items(raw?.comments)) {
  return {
    ...(comments.length > COMMENT_LIMIT && { truncated: true }),
    ...issueShape(raw),
    description: clean(raw?.description ?? raw?.body, 20_000),
    comments: comments.slice(-COMMENT_LIMIT).map(shownComment),
  };
}

export function listShape(raw) {
  const all = items(raw);
  return {
    issues: all.slice(0, LIST_LIMIT).map(issueShape),
    ...(all.length >= LIST_LIMIT && { truncated: true }),
  };
}

export function sameText(a, b) {
  const flat = (text) => String(text).replace(/\s+/g, " ").trim();
  return flat(a) === flat(b);
}

const SKEW_MS = 120_000;

export function since(stamp) {
  const time = Date.parse(stamp);
  return Number.isNaN(time) ? "" : new Date(time - SKEW_MS).toISOString();
}

export function findComment(comments, { id, body, created }) {
  return comments.find(
    (comment) =>
      (id && comment.id === id) ||
      (comment.mine !== false &&
        sameText(comment.body, clean(body, MATCH_LIMIT)) &&
        comment.created >= since(created)),
  );
}

export function findIssue(issues, { title, created }) {
  return items(issues).find(
    (issue) =>
      sameText(oneLine(issue?.title, 256), title) &&
      (issue.createdAt === undefined || issue.createdAt >= since(created)),
  );
}
