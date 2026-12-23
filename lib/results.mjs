import { PAST, fold, ready, summary, finishSent } from "./deliver.mjs";
import { contentOf } from "./entry.mjs";
import { TrackerError, classify, reasonOf, refuse } from "./errors.mjs";
import { reply } from "./kit.mjs";
import { detailOf, oneLine } from "./text.mjs";

const proofOf = (entry, store) =>
  store.seal(["step", entry.name, contentOf(entry, ["step", "maybeSent"])]);

export function handOut(entry, context, { forced, more } = {}) {
  const { store } = context;
  const { adapter, work } = ready(entry, context);
  const commentId =
    work.job === "progress"
      ? store.progress(adapter.slug(work.repo, work.issue), work.target)
      : "";
  const probes = entry.maybeSent && adapter.probes(work);
  const step = forced ?? (probes ? "probe" : adapter.firstStep(work));
  const call = adapter.stepCall(work, step, commentId);
  const handed = {
    ...entry,
    step,
    tries: forced ? entry.tries : entry.tries + 1,
    maybeSent: entry.maybeSent || step === "write",
    detail: "",
  };
  store.save({ ...handed, proof: proofOf(handed, store) });
  return reply.agent(entry.name, call, more);
}

function handedOut(job, request, { store }) {
  const open = store
    .pending()
    .filter((entry) => entry.step && entry.proof === proofOf(entry, store))
    .filter((entry) => job === "send" || entry.job === job);
  const name = request.entry ?? request.result.entry;
  const found = open.find((entry) => entry.name === name);
  const names = open.map((entry) => entry.name).join(", ") || "none";
  return found ?? refuse(`send back the entry of the call; open: ${names}`);
}

function finish(found, applied, { adapter, work }, context) {
  const { store } = context;
  const sent = applied.sent ?? {};
  if (work.job === "progress" && sent.commentId) {
    const slug = adapter.slug(work.repo, work.issue);
    store.keepProgress(slug, work.target, sent.commentId);
  }
  const outcome = {
    link: sent.url,
    ...(work.job === "create" && { id: sent.id }),
    ...(applied.dropped && { dropped: applied.dropped }),
    ...(applied.note && { dropped: PAST, note: applied.note }),
  };
  const made = work.job === "create" ? sent.id : work.issue;
  finishSent(found, { link: sent.url, id: made }, store);
  return summary(work, outcome, adapter);
}

function failed(found, error, context) {
  const { store, adapter } = context;
  if (found.job === "progress" && error.kind === "not-found") {
    store.keepProgress(adapter.slug(found.repo, found.issue), "", "");
  }
  const saved = store.save({
    ...found,
    step: "",
    proof: "",
    reason: reasonOf(error),
    detail: error.message,
    maybeSent: found.step === "write" ? error.uncertain : found.maybeSent,
  });
  return fold(saved, store);
}

export async function resume(job, request, context, { position, sendData }) {
  const { store } = context;
  return store.lock(async () => {
    const found = handedOut(job, request, context);
    const { result } = request;
    try {
      if (result.ok !== true) {
        const why = result.error ?? "the tool call failed";
        throw classify(detailOf(oneLine(why, 400)));
      }
      const prepared = ready(found, context);
      const { adapter, work } = prepared;
      const applied = adapter.applyStep(work, found.step, result.response);
      if (applied.commentId) {
        const slug = adapter.slug(work.repo, work.issue);
        store.keepProgress(slug, work.target, applied.commentId);
      }
      if (applied.next) {
        const more = job === "send" && {
          remaining: sendData(context, []).data.remaining,
        };
        return handOut(found, context, { forced: applied.next, more });
      }
      const done = finish(found, applied, prepared, context);
      return job === "send" ? sendData(context, [done]) : reply.done(done);
    } catch (error) {
      if (!(error instanceof TrackerError)) throw error;
      const kept = failed(found, error, context);
      return job === "send"
        ? sendData(context, [])
        : reply.staged(kept, position(kept, store));
    }
  });
}
