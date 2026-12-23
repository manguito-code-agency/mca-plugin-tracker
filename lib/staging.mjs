import { readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { ENTRY_NAME, byAge, parseEntry, render, slugOf } from "./entry.mjs";
import { refuse } from "./errors.mjs";
import {
  createOnce,
  readJson,
  readSmall,
  safeFolder,
  writeWhole,
} from "./files.mjs";
import { withLock } from "./lock.mjs";
import { mark } from "./merge.mjs";
import { signer } from "./signing.mjs";

export const PENDING_LIMIT = 200;
export const DONE_LIMIT = 200;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
export const HELD_AFTER_MS = 30 * 86_400_000;
const COMMENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const READ_NOTE = /^read-(list|get-[A-Z][A-Z0-9]{0,9}-\d{1,7})$/;

export function openStore({
  workspace,
  stateDir,
  configDir,
  now = Date.now,
  uid,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
  const rel = relative(workspace, stateDir);
  const folder = (name = "") => safeFolder(workspace, join(rel, name));
  const keys = signer({ configDir, workspace, uid });
  const stamp = () => new Date(now()).toISOString();
  const seal = (value) => keys.sign(JSON.stringify(value));

  const names = (dir) =>
    readdirSync(folder(dir)).filter((name) => ENTRY_NAME.test(name));

  function load(dir, name) {
    const raw = readSmall(join(folder(dir), name), 262_144);
    const entry = parseEntry(name, raw, keys.verify);
    return dir === "pending" && entry.sent
      ? { name, unreadable: "already sent" }
      : entry;
  }

  const all = (dir) => names(dir).map((name) => load(dir, name));
  const good = (entries) =>
    entries.filter((entry) => !entry.unreadable).sort(byAge);

  const text = (entry) => render(entry, entry.signed ? keys.sign : null);

  function remove(dir, name) {
    rmSync(join(folder(dir), name), { force: true });
  }

  function pending() {
    const entries = good(all("pending"));
    const taken = (list) =>
      list
        .filter((entry) => entry.signed && entry.absorbed)
        .flatMap((entry) => entry.absorbed.split(","));
    const records = done();
    const gone = new Set([
      ...taken(entries),
      ...taken(records),
      ...records.map(mark),
    ]);
    const spent = (entry) => entry.signed && gone.has(mark(entry));
    for (const entry of entries.filter(spent)) {
      remove("pending", entry.name);
    }
    return entries.filter((entry) => !spent(entry));
  }

  const done = () => good(all("done")).filter((entry) => entry.signed);

  function add(fields) {
    if (pending().filter((entry) => entry.signed).length >= PENDING_LIMIT) {
      refuse("the staging area is full; send or clear it first");
    }
    const at = stamp();
    const stem = `${at.slice(0, 10)}-${slugOf(fields.issue)}-${fields.job}`;
    const taken = new Set([...names("pending"), ...names("done")]);
    for (let n = 1; n <= taken.size + 1; n += 1) {
      const name = `${stem}-${n}.md`;
      const entry = {
        ...fields,
        name,
        created: at,
        updated: at,
        signed: true,
      };
      if (taken.has(name)) continue;
      if (createOnce(join(folder("pending"), name), text(entry))) return entry;
    }
    return refuse("too many staged entries with the same name today");
  }

  return {
    stamp,
    now,
    seal,
    stale: (entry) => now() - Date.parse(entry.created) > HELD_AFTER_MS,
    pending,
    done,
    add,
    unreadable: () =>
      all("pending")
        .filter((entry) => entry.unreadable)
        .map(({ name, unreadable }) => ({ entry: name, why: unreadable })),

    save(entry) {
      const next = { ...entry, updated: stamp() };
      writeWhole(join(folder("pending"), entry.name), text(next));
      return next;
    },

    remove: (name) => remove("pending", name),

    finish(entry, { link = "", id = "" } = {}) {
      const record = {
        ...entry,
        step: "",
        proof: "",
        sent: stamp(),
        link,
        sentId: id,
        signed: true,
      };
      writeWhole(join(folder("done"), entry.name), text(record));
      remove("pending", entry.name);
      const old = good(all("done"));
      for (const item of old.slice(0, Math.max(0, old.length - DONE_LIMIT))) {
        remove("done", item.name);
      }
    },

    sentAlready(entry, since) {
      return done().find(
        (item) => item.key === entry.key && (item.sent ?? "") >= since,
      );
    },

    progress(slug, target) {
      if (!SLUG.test(slug)) return "";
      const record = readJson(join(folder("progress"), `${slug}.json`), 4096);
      const id = record?.commentId;
      const sound =
        typeof id === "string" &&
        COMMENT_ID.test(id) &&
        keys.verify(JSON.stringify([slug, target, id]), record.sig);
      return sound ? id : "";
    },

    keepProgress(slug, target, commentId) {
      if (!SLUG.test(slug)) refuse("that issue name cannot be a file name");
      const path = join(folder("progress"), `${slug}.json`);
      if (!COMMENT_ID.test(commentId ?? "")) {
        rmSync(path, { force: true });
        return;
      }
      const sig = seal([slug, target, commentId]);
      const record = { commentId, updated: stamp(), sig };
      writeWhole(path, `${JSON.stringify(record)}\n`);
    },

    note(name) {
      if (!READ_NOTE.test(name)) return null;
      const record = readJson(join(folder(), `${name}.json`), 262_144);
      const sound =
        record && keys.verify(JSON.stringify([name, record.value]), record.sig);
      return sound ? record.value : null;
    },

    keepNote(name, value) {
      const record = { value, sig: seal([name, value]) };
      writeWhole(join(folder(), `${name}.json`), JSON.stringify(record));
    },

    dropNote(name) {
      rmSync(join(folder(), `${name}.json`), { force: true });
    },

    openNotes: () =>
      readdirSync(folder())
        .map((file) => file.replace(/\.json$/, ""))
        .filter((name) => READ_NOTE.test(name)),

    lock: (work, busy) =>
      withLock({ path: join(folder(), "lock"), now, sleep }, work, busy),
  };
}
