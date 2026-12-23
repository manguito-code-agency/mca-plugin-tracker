import { spawn as nodeSpawn } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, extname, isAbsolute, join } from "node:path";
import { isInside } from "./files.mjs";
import { TrackerError } from "./errors.mjs";

export const CALL_TIMEOUT_MS = 12_000;
export const OUTPUT_LIMIT = 1_048_576;
const CLOSE_GRACE_MS = 200;
const PASSED = [
  "HOME",
  "USER",
  "LOGNAME",
  "USERNAME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
];

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const inside = (path, workspace) =>
  isInside(path, workspace) || isInside(real(path), real(workspace));

function folders({ env, workspace }) {
  return (env.PATH ?? env.Path ?? "")
    .split(delimiter)
    .filter((folder) => isAbsolute(folder) && !inside(folder, workspace));
}

function isProgram(file, platform) {
  try {
    if (!statSync(file).isFile()) return false;
    if (platform !== "win32") accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findProgram(name, context) {
  const names =
    context.platform === "win32" && !extname(name)
      ? [`${name}.exe`, `${name}.com`]
      : [name];
  for (const folder of folders(context)) {
    for (const candidate of names) {
      const file = join(folder, candidate);
      if (isProgram(file, context.platform)) {
        return inside(file, context.workspace) ? null : file;
      }
    }
  }
  return null;
}

function childEnv(context, extra) {
  const passed = PASSED.filter((name) => context.env[name] !== undefined).map(
    (name) => [name, context.env[name]],
  );
  return {
    ...Object.fromEntries(passed),
    PATH: folders(context).join(delimiter),
    ...extra,
  };
}

function kill(child, platform) {
  try {
    if (platform !== "win32" && child.pid !== undefined) {
      process.kill(-child.pid, "SIGKILL");
      return;
    }
  } catch {
    child.kill("SIGKILL");
    return;
  }
  child.kill("SIGKILL");
}

export function createRunner(context) {
  const {
    platform,
    spawn = nodeSpawn,
    now = Date.now,
    deadline = now() + 26_000,
    timeoutMs = CALL_TIMEOUT_MS,
  } = context;

  const left = () => Math.min(timeoutMs, deadline - now());

  return function run(name, args, { cwd, env = {}, input = "" } = {}) {
    const file = findProgram(name, context);
    if (file === null) {
      return Promise.reject(
        new TrackerError(
          "provider-error",
          `${name} was not found on PATH outside the workspace`,
        ),
      );
    }
    const limit = left();
    if (limit <= 0) {
      return Promise.reject(
        new TrackerError("offline", "ran out of time before the call"),
      );
    }
    return new Promise((done, fail) => {
      const output = { stdout: [], stderr: [] };
      let size = 0;
      let problem = null;
      let grace = null;
      let child = null;
      let settled = false;
      const failed = (detail) =>
        new TrackerError("provider-error", detail, { uncertain: true });
      const finish = (status) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(grace);
        child.stdout.destroy();
        child.stderr.destroy();
        if (problem !== null) {
          fail(failed(problem));
          return;
        }
        const text = (part) => Buffer.concat(output[part]).toString("utf8");
        done({ status, stdout: text("stdout"), stderr: text("stderr") });
      };
      const stop = (detail) => {
        problem ??= detail;
        kill(child, platform);
        grace ??= setTimeout(() => finish(null), CLOSE_GRACE_MS);
      };
      const keep = (part) => (chunk) => {
        size += chunk.length;
        if (size > OUTPUT_LIMIT) stop(`${name} printed too much`);
        else output[part].push(Buffer.from(chunk));
      };
      let timer = null;
      try {
        child = spawn(file, args, {
          cwd,
          env: childEnv(context, env),
          shell: false,
          stdio: ["pipe", "pipe", "pipe"],
          detached: platform !== "win32",
          windowsHide: true,
        });
      } catch {
        fail(new TrackerError("provider-error", `${name} could not start`));
        return;
      }
      timer = setTimeout(() => stop(`${name} timed out`), limit);
      child.stdout.on("data", keep("stdout"));
      child.stderr.on("data", keep("stderr"));
      child.on("error", () => {
        problem ??= `${name} could not start`;
        finish(null);
      });
      child.on("close", finish);
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  };
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new TrackerError("provider-error", "the answer is not valid JSON", {
      uncertain: true,
    });
  }
}
