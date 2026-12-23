import { randomBytes } from "node:crypto";
import { linkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { TrackerError } from "./errors.mjs";
import { lstat, readSmall } from "./files.mjs";

const STALE_MS = 45_000;
const WAIT_MS = 5_000;
const SKEW_MS = 1_000;

function isStale(path, text, now) {
  const stat = lstat(path);
  if (!stat) return false;
  const held = Number(text?.split(" ")[0]) || stat.mtimeMs;
  const age = now - held;
  return age >= STALE_MS || age < -SKEW_MS;
}

function steal(path, seen) {
  const aside = `${path}.${randomBytes(6).toString("hex")}.stale`;
  try {
    renameSync(path, aside);
  } catch {
    return;
  }
  if (readSmall(aside, 128) !== seen) {
    try {
      linkSync(aside, path);
    } catch {
      rmSync(aside, { force: true });
    }
  }
  rmSync(aside, { force: true, recursive: true });
}

export async function withLock({ path, now, sleep }, work, busy) {
  const token = randomBytes(8).toString("hex");
  const until = now() + WAIT_MS;
  for (;;) {
    try {
      writeFileSync(path, `${now()} ${token}`, { flag: "wx", mode: 0o600 });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const seen = readSmall(path, 128);
    if (isStale(path, seen, now())) {
      steal(path, seen);
      continue;
    }
    if (now() >= until) {
      if (busy) return busy();
      throw new TrackerError("provider-error", "another send is running");
    }
    await sleep(100);
  }
  try {
    return await work();
  } finally {
    if (readSmall(path, 128)?.endsWith(token)) rmSync(path, { force: true });
  }
}
