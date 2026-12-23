import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { Refusal } from "./errors.mjs";

export function isInside(path, root) {
  const rest = relative(resolve(root), resolve(path));
  return rest === "" || (!isAbsolute(rest) && rest.split(sep)[0] !== "..");
}

export const lstat = (path) => lstatSync(path, { throwIfNoEntry: false });

export function safeFolder(root, rel) {
  let folder = resolve(root);
  const target = resolve(folder, rel);
  if (!isInside(target, folder)) {
    throw new Refusal(`${rel} leaves ${root}`);
  }
  for (const part of relative(folder, target).split(sep).filter(Boolean)) {
    folder = join(folder, part);
    if (lstat(folder) === undefined) {
      mkdirSync(folder, { mode: 0o700, recursive: true });
    }
    if (!lstat(folder).isDirectory()) {
      throw new Refusal(`${folder} is a link or not a folder`);
    }
  }
  return folder;
}

export function readSmall(path, max = 131_072) {
  if (!lstat(path)?.isFile()) return null;
  const descriptor = openSync(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > max) return null;
    const buffer = Buffer.alloc(stat.size);
    const length = readSync(descriptor, buffer, 0, stat.size, 0);
    return buffer.subarray(0, length).toString("utf8");
  } finally {
    closeSync(descriptor);
  }
}

export function writeWhole(path, text) {
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export function readJson(path, max) {
  try {
    const value = JSON.parse(readSmall(path, max) ?? "");
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export function neutralFolder(configDir) {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  return safeFolder(configDir, "tracker-cwd");
}

export function createOnce(path, text) {
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}
