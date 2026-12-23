import { byAge, sendOrder } from "./entry.mjs";
import { Refusal, TrackerError, reasonOf } from "./errors.mjs";
import { absorbing, mark, mergeEntries } from "./merge.mjs";
import { findComment } from "./shapes.mjs";
import { rankOf, TARGETS } from "./states.mjs";

const CLOSED_RANK = 4;
export const PAST = "already at or past that state";

export const marked = (body, sign) =>
  String(body)
    .split("\n")
    .some((line) => line.trim() === sign);

export const withMark = (body, sign) => (sign ? `${body}\n\n${sign}` : body);

function held(detail) {
  throw new TrackerError("permission", detail);
}

export function createdEntry(name, store) {
  const is = (entry) =>
    entry.name === name ||
    (entry.absorbed ?? "")
      .split(",")
      .some((item) => item.startsWith(`${name}@`));
  const sent = store.done().find(is);
  if (sent) return sent;
  const waiting = store.pending().find((entry) => entry.signed && is(entry));
  return waiting ? { ...waiting, sentId: "" } : null;
}

export function heldWhy(entry, { adapter, store }) {
  if (!entry.signed) {
    return "not written by this plugin, or changed since; show it, then send it by its entry name";
  }
  if (entry.adapter && entry.adapter !== adapter.name) {
    return `written for the ${entry.adapter} adapter`;
  }
  if (entry.after && !createdEntry(entry.after, store)) {
    return `the create ${entry.after} is gone`;
  }
  if (store.stale(entry)) {
    return "written more than 30 days ago; send it by its entry name";
  }
  const moved =
    adapter.name !== "github" &&
    entry.target &&
    entry.target !== adapter.targetNow;
  return moved
    ? `written for ${entry.target}, not ${adapter.targetNow}; send it by its entry name to use ${entry.target}`
    : "";
}

export function waitsFor(entry, store) {
  if (!entry.after) return "";
  return createdEntry(entry.after, store)?.sentId ? "" : entry.after;
}

export function ready(entry, context) {
  const { store } = context;
  if (entry.adapter && entry.adapter !== context.adapter.name) {
    held(`written for the ${entry.adapter} adapter`);
  }
  let { issue } = entry;
  if (entry.after) {
    const made = createdEntry(entry.after, store);
    if (!made) held(`the create ${entry.after} is gone`);
    if (!made.sentId) {
      throw Object.assign(
        new TrackerError("offline", `waits for the create ${entry.after}`),
        { waiting: true },
      );
    }
    issue = made.sentId;
  }
  try {
    const { adapter, repo, target } = context.adapter.locate(entry, context);
    if (entry.job !== "create") {
      issue = adapter.issueId(issue) ?? held("the entry names no issue");
    }
    return { adapter, work: { ...entry, issue, repo, target } };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return held(error.message);
  }
}

async function editRecorded(work, { adapter, store }, slug, body) {
  const recorded = store.progress(slug, work.target);
  if (!recorded) return null;
  if (!(await adapter.mayEdit(work.repo, work.issue, recorded))) return null;
  try {
    return await adapter.updateComment(work.repo, recorded, body);
  } catch (error) {
    if (error.kind !== "not-found") throw error;
    return null;
  }
}

async function deliverProgress(work, context) {
  const { adapter, store } = context;
  const slug = adapter.slug(work.repo, work.issue);
  const body = withMark(work.body, adapter.progressMark);
  const edited = await editRecorded(work, context, slug, body);
  if (edited) return edited;
  if (work.maybeSent) {
    const id = await adapter.sentProgress?.(work.repo, work.issue, body);
    if (id) {
      store.keepProgress(slug, work.target, id);
      return { id };
    }
  }
  const chosen = adapter.chooseId?.(`${slug}\0${work.created}\0${work.key}`);
  if (chosen) store.keepProgress(slug, work.target, chosen);
  const added = await adapter.addComment(work.repo, work.issue, body, chosen);
  store.keepProgress(slug, work.target, added.id);
  return added;
}

const linkOf = (value) => value?.url ?? "";

const DELIVERIES = {
  async create(work, { adapter }) {
    const { repo, title, body, assign, created } = work;
    const found = work.maybeSent
      ? await adapter.findCreated(repo, { title, created })
      : null;
    const made = found ?? (await adapter.create(repo, { title, body, assign }));
    return { id: made.id, link: linkOf(made) };
  },

  async comment(work, { adapter }) {
    const { repo, issue, body } = work;
    const id = adapter.chooseId?.(`${work.key}\0${work.created}`);
    if (work.maybeSent) {
      const comments = await adapter.comments(repo, issue);
      const seen = findComment(comments, { ...work, id });
      if (seen) return { link: seen.url };
    }
    return { link: linkOf(await adapter.addComment(repo, issue, body, id)) };
  },

  async progress(work, context) {
    return { link: linkOf(await deliverProgress(work, context)) };
  },

  async "link-pr"(work, { adapter }) {
    const { repo, issue, pr, body } = work;
    return { link: linkOf(await adapter.link(repo, issue, pr, body)) };
  },

  async move(work, { adapter }) {
    const { repo, issue, body, assign } = work;
    const current = await adapter.get(repo, issue, { withComments: false });
    const rank = rankOf(current);
    if (rank === null) {
      return { dropped: "the current state is unknown, not moved" };
    }
    if (rank < TARGETS[body]) {
      const moved = await adapter.setState(repo, issue, body, { assign });
      return { ...moved, link: current.url };
    }
    const assigns = assign && rank < CLOSED_RANK;
    if (assigns) await adapter.assign(repo, issue);
    return {
      dropped: PAST,
      ...(assigns && { note: "assigned to you" }),
      link: current.url,
    };
  },
};

export function summary(work, outcome, adapter) {
  const issue = outcome.id ?? work.issue;
  return {
    job: work.job,
    issue,
    display: adapter.display(issue),
    ...(work.target && { target: work.target }),
    ...(work.repo && { repo: work.repo }),
    ...(work.branch && { branch: work.branch }),
    ...(outcome.id && { id: outcome.id }),
    ...(outcome.link && { link: outcome.link }),
    ...(work.pr && { pr: work.pr }),
    ...(outcome.note && { note: outcome.note }),
    ...(outcome.dropped && { dropped: outcome.dropped }),
  };
}

const SAME = ["job", "adapter", "target", "issue", "after"];

function superseded(delivered, store) {
  const beaten = {
    progress: () => true,
    move: (other) => TARGETS[other.body] <= TARGETS[delivered.body],
  }[delivered.job];
  if (!beaten) return [];
  return store
    .pending()
    .filter(
      (other) =>
        other.name !== delivered.name &&
        other.signed &&
        SAME.every((field) => other[field] === delivered[field]) &&
        byAge(other, delivered) < 0 &&
        beaten(other),
    );
}

export function finishSent(entry, outcome, store) {
  const older = superseded(entry, store);
  const absorbed = absorbing(
    entry.absorbed,
    ...older.flatMap((other) => [mark(other), other.absorbed]),
  );
  store.finish({ ...entry, absorbed }, outcome);
  for (const other of older) store.remove(other.name);
}

export function fold(entry, store) {
  for (const other of store.pending()) {
    if (other.name === entry.name || byAge(other, entry) > 0) continue;
    if (store.stale(other)) continue;
    const merged = mergeEntries(other, entry);
    if (merged === null) continue;
    const { reason, detail } = entry;
    const kept = store.save({ ...merged, reason, detail });
    store.remove(entry.name);
    return kept;
  }
  return entry;
}

export function mergeAll(entries, store) {
  const kept = [];
  for (const entry of [...entries].sort(sendOrder)) {
    const index = kept.findIndex((item) => mergeEntries(item, entry) !== null);
    if (index === -1) {
      kept.push(entry);
      continue;
    }
    kept[index] = store.save(mergeEntries(kept[index], entry));
    store.remove(entry.name);
  }
  return kept;
}

export const position = (entry, store) =>
  store
    .pending()
    .sort(sendOrder)
    .findIndex(
      (item) =>
        item.name === entry.name || item.absorbed?.includes(mark(entry)),
    ) + 1;

export async function attempt(entry, context) {
  const { store } = context;
  let prepared;
  try {
    prepared = ready(entry, context);
  } catch (error) {
    if (!(error instanceof TrackerError)) throw error;
    const kept = store.save({
      ...entry,
      reason: reasonOf(error),
      detail: error.message,
    });
    return { error, entry: kept };
  }
  const { adapter, work } = prepared;
  const saved = store.save({
    ...entry,
    tries: entry.tries + 1,
    maybeSent: true,
    detail: "",
  });
  try {
    const outcome = await DELIVERIES[entry.job](
      { ...work, maybeSent: entry.maybeSent },
      { ...context, adapter },
    );
    const made = entry.job === "create" ? outcome.id : work.issue;
    finishSent(saved, { link: outcome.link, id: made }, store);
    return { outcome: summary(work, outcome, adapter) };
  } catch (error) {
    if (!(error instanceof TrackerError)) throw error;
    const failed = store.save({
      ...saved,
      reason: reasonOf(error),
      detail: error.message,
      maybeSent: entry.maybeSent || error.uncertain,
    });
    return { error, entry: failed };
  }
}
