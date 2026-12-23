import { BODY_LIMIT, keyOf } from "./entry.mjs";
import { TARGETS } from "./states.mjs";

const MERGERS = {
  comment(into, next) {
    if (into.body === next.body) return into;
    const body = `${into.body}\n\n---\n\n${next.body}`;
    return body.length > BODY_LIMIT ? null : { ...into, body };
  },
  progress: (into, next) => ({ ...into, body: next.body }),
  move: (into, next) => ({
    ...into,
    body: TARGETS[next.body] >= TARGETS[into.body] ? next.body : into.body,
    assign: into.assign || next.assign,
  }),
  "link-pr": (into, next) => (into.pr === next.pr ? into : null),
  create: (into, next) => (into.key === next.key ? into : null),
};

const SAME = ["job", "adapter", "target", "issue", "after"];

export const mark = (entry) => `${entry.name}@${entry.created}`;

const MARK_LIMIT = 500;

export const absorbing = (...lists) =>
  lists
    .flatMap((list) => (list ?? "").split(","))
    .filter(Boolean)
    .slice(-MARK_LIMIT)
    .join(",");

export function mergeEntries(into, next) {
  const apart =
    SAME.some((field) => into[field] !== next[field]) ||
    !into.signed ||
    !next.signed ||
    into.maybeSent ||
    next.maybeSent;
  if (apart) return null;
  const merged = MERGERS[into.job](into, next);
  if (merged === null) return null;
  const absorbed = absorbing(into.absorbed, mark(next), next.absorbed);
  const key = into.job === "create" ? into.key : keyOf(merged);
  return { ...merged, key, absorbed };
}
