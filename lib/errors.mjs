import { detailOf } from "./text.mjs";

export class TrackerError extends Error {
  constructor(kind, detail, { uncertain = false } = {}) {
    super(detailOf(detail));
    this.kind = kind;
    this.uncertain = uncertain;
  }
}

export class Refusal extends Error {}

export function refuse(reason) {
  throw new Refusal(reason);
}

const RULES = [
  [/rate.?limit|HTTP 429|too many requests/i, "offline", false],
  [
    /usage limit|free (issue )?limit|plan limit|upgrade your plan/i,
    "plan-limit",
  ],
  [
    /timed? ?out|connection reset|HTTP 5\d\d|server error|bad gateway/i,
    "provider-error",
    true,
  ],
  [
    /dns error|could not resolve host|no such host|connection refused|network is unreachable|error connecting to|failed to lookup/i,
    "offline",
  ],
  [/error sending request|dial tcp/i, "offline", true],
  [
    /HTTP 403|forbidden|permission|not authorized|resource not accessible|must have (push|admin)/i,
    "permission",
  ],
  [
    /HTTP 401|bad credentials|authentication|auth login|not logged in|no api key/i,
    "signed-out",
  ],
  [/not found|could not resolve to|HTTP 404/i, "not-found"],
];

export function classify(text) {
  const rule = RULES.find(([pattern]) => pattern.test(text));
  const [, kind, uncertain] = rule ?? [null, "provider-error", true];
  return new TrackerError(kind, text || "no error text", { uncertain });
}

export const NEEDS_OWNER = ["signed-out", "permission", "plan-limit"];

export function reasonOf(error) {
  return error.kind === "not-found" ? "permission" : error.kind;
}
