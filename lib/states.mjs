export const TARGETS = {
  todo: 1,
  "in-progress": 2,
  "in-review": 3,
  done: 4,
  canceled: 4,
};

const KINDS = {
  triage: 0,
  backlog: 0,
  unstarted: 1,
  started: 2,
  completed: 4,
  canceled: 4,
  duplicate: 4,
};

const NAMES = [
  [/\b(to.?do|unstarted|not started|open)\b/i, 1],
  [/\b(backlog|triage)\b/i, 0],
  [/\breview\b/i, 3],
  [/\b(done|completed?|cancell?ed|duplicate|closed)\b/i, 4],
  [/\b(progress|started|doing)\b/i, 2],
];

export function rankOf({ stateKind, state }) {
  if (stateKind === "started" && /review/i.test(state ?? "")) return 3;
  if (Object.hasOwn(KINDS, stateKind)) return KINDS[stateKind];
  return NAMES.find(([pattern]) => pattern.test(state ?? ""))?.[1] ?? null;
}
