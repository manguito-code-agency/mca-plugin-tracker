import { homedir as osHomedir } from "node:os";
import { githubAdapter } from "../adapters/github.mjs";
import { linearAdapter } from "../adapters/linear.mjs";
import { mcpAdapter } from "../adapters/linear-mcp.mjs";
import { Refusal, TrackerError, refuse } from "./errors.mjs";
import { position } from "./deliver.mjs";
import { listPending, send, sendData, write, WRITE_JOBS } from "./jobs.mjs";
import { reply, seam as readSeam } from "./kit.mjs";
import { read, resumeRead } from "./reads.mjs";
import { resume } from "./results.mjs";
import { createRunner, findProgram } from "./run.mjs";
import { openStore } from "./staging.mjs";
import { detailOf } from "./text.mjs";

const ADAPTERS = {
  github: githubAdapter,
  linear: linearAdapter,
  "linear-mcp": mcpAdapter,
};

export function connect(options = {}) {
  const context = {
    env: process.env,
    homedir: osHomedir(),
    platform: process.platform,
    now: Date.now,
    ...options,
  };
  const seam = readSeam(context);
  const { adapter: name } = seam.config;
  if (!Object.hasOwn(ADAPTERS, name)) {
    refuse("no tracker adapter is configured; run mca plugin update tracker");
  }
  const deadline = context.now() + 26_000;
  const run = createRunner({
    ...context,
    workspace: seam.workspace,
    deadline,
  });
  const make = (config) => ADAPTERS[name]({ run, seam: { ...seam, config } });
  return {
    seam,
    deadline,
    run,
    platform: context.platform,
    has: (program) =>
      findProgram(program, { ...context, workspace: seam.workspace }) !== null,
    adapter: make(seam.config),
    adapterFor: (place) => make({ ...seam.config, ...place }),
    store: openStore({ ...context, ...seam }),
  };
}

const JOBS = {
  list: (request, context) => read("list", request, context),
  get: (request, context) => read("get", request, context),
  pending: listPending,
  send,
  ...Object.fromEntries(
    WRITE_JOBS.map((job) => [
      job,
      (request, context) => write(job, request, context),
    ]),
  ),
};

function answer(job, request, context) {
  if (request.result === undefined) return JOBS[job](request, context);
  if (!context.adapter.agent) refuse("this adapter takes no tool results");
  const { result } = request;
  if (result === null || typeof result !== "object") {
    refuse("result must be an object with ok and response or error");
  }
  if (job === "list" || job === "get") {
    return resumeRead(job, request, context);
  }
  return resume(job, request, context, { position, sendData });
}

export async function provide(job, request, options) {
  if (!Object.hasOwn(JOBS, job)) return reply.unsupported();
  try {
    return await answer(job, request, connect(options));
  } catch (error) {
    if (error instanceof Refusal || error instanceof TrackerError) {
      return reply.refused(detailOf(error.message));
    }
    throw error;
  }
}
