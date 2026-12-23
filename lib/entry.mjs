import { createHash } from "node:crypto";
import { TARGETS } from "./states.mjs";
import { clean, oneLine, webAddress } from "./text.mjs";

export const BODY_LIMIT = 60_000;
export const ENTRY_NAME = /^\d{4}-\d{2}-\d{2}-[A-Za-z0-9._-]{1,120}\.md$/;
export const JOBS = ["create", "link-pr", "comment", "progress", "move"];
export const STEPS = ["probe", "read", "write", "assign"];
export const ADAPTERS = ["github", "linear", "linear-mcp"];
const REASONS = [
  "offline",
  "signed-out",
  "permission",
  "plan-limit",
  "provider-error",
];
const FIELDS = [
  "job",
  "issue",
  "key",
  "pr",
  "repo",
  "branch",
  "reason",
  "tries",
  "created",
  "updated",
  "adapter",
  "target",
  "name",
  "detail",
  "title",
  "assign",
  "maybeSent",
  "step",
  "proof",
  "after",
  "absorbed",
  "sent",
  "link",
  "sentId",
];
const FORMS = {
  issue: /^(new|[1-9]\d{0,8}|[A-Z][A-Z0-9]{0,9}-\d{1,7})$/,
  repo: /^(?:\.\/)?(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)*$/,
  target: /^(?!.*\.\.)[A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)?$/,
  created: /^$|^\d{4}-\d{2}-\d{2}T[\d:.]{8,12}Z$/,
  after: /^$|^\d{4}-\d{2}-\d{2}-[A-Za-z0-9._-]{1,120}\.md$/,
  sentId: /^$|^[A-Za-z0-9_-]{1,64}$/,
};

export const fullHash = (text) =>
  createHash("sha256").update(text).digest("hex");

export const hashOf = (text) => fullHash(text).slice(0, 16);

export function keyOf({ job, target, issue, pr, title, body, after }) {
  const text = hashOf(`${title ?? ""}\0${body ?? ""}\0${after ?? ""}`);
  return [job, target, issue, pr, text].join(":");
}

export const slugOf = (text) =>
  String(text)
    .replace(/[^A-Za-z0-9._-]+/g, ".")
    .replace(/^\.+/, "")
    .slice(0, 80) || "new";

const STEERING = [
  "job",
  "issue",
  "adapter",
  "target",
  "repo",
  "branch",
  "pr",
  "title",
  "body",
  "assign",
  "after",
  "key",
  "created",
];

export const contentOf = (entry, more = []) =>
  JSON.stringify(
    [...STEERING, ...more].map((field) => String(entry[field] ?? "")),
  );

const numberOf = (name) => Number(/-(\d+)\.md$/.exec(name)?.[1] ?? 0);

export const byAge = (a, b) =>
  a.created.localeCompare(b.created) ||
  numberOf(a.name) - numberOf(b.name) ||
  a.name.localeCompare(b.name);

export const sendOrder = (a, b) =>
  JOBS.indexOf(a.job) - JOBS.indexOf(b.job) || byAge(a, b);

const limitOf = (field) => (field === "absorbed" ? 40_000 : 1500);

export function render(entry, sign) {
  const head = FIELDS.filter(
    (field) => entry[field] !== undefined && entry[field] !== "",
  ).map(
    (field) => `${field}: ${oneLine(String(entry[field]), limitOf(field))}`,
  );
  const text = (lines) =>
    `---\n${lines.join("\n")}\n---\n${entry.body ?? ""}\n`;
  if (!sign) return text(head);
  return text([...head, `sig: ${sign(text(head))}`]);
}

function split(raw) {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(raw);
  if (match === null) return null;
  const lines = match[1].split("\n");
  const values = Object.fromEntries(
    lines
      .map((line) => /^([A-Za-z]+):\s?(.*)$/.exec(line))
      .filter((line) => line !== null && FIELDS.includes(line[1]))
      .map(([, field, value]) => [field, oneLine(value, limitOf(field))]),
  );
  const signature = /^sig: ([0-9a-f]+)$/.exec(lines.at(-1))?.[1];
  const unsigned =
    signature && raw.replace(`\nsig: ${signature}\n---\n`, "\n---\n");
  return { values, body: match[2], signature, unsigned };
}

function problemOf(entry) {
  if (!JOBS.includes(entry.job)) return "unknown job";
  const bad = Object.keys(FORMS).find(
    (field) => !FORMS[field].test(entry[field]),
  );
  if (bad) return `bad ${bad}`;
  if (entry.adapter && !ADAPTERS.includes(entry.adapter)) return "bad adapter";
  if (entry.step && !STEPS.includes(entry.step)) return "bad step";
  if (entry.pr && !webAddress(entry.pr)) return "bad pull request address";
  if (entry.job === "create") return entry.title ? "" : "no title";
  if (entry.issue === "new" && !entry.after) return "no issue";
  if (entry.job === "move") {
    return Object.hasOwn(TARGETS, entry.body) ? "" : "no state";
  }
  if (entry.job === "link-pr") return entry.pr ? "" : "no pull request";
  return entry.body ? "" : "no text";
}

export function parseEntry(name, raw, verify) {
  const unreadable = (why) => ({ name, unreadable: why });
  if (raw === null) return unreadable("too large, or not a plain file");
  const parts = split(raw);
  if (parts === null) return unreadable("no front matter");
  const { values, signature, unsigned } = parts;
  const reason = REASONS.includes(values.reason)
    ? values.reason
    : "provider-error";
  const entry = {
    issue: "new",
    pr: "",
    repo: "",
    target: "",
    branch: "",
    created: "",
    updated: "",
    after: "",
    sentId: "",
    ...values,
    name,
    reason,
    tries: Number(values.tries) || 0,
    assign: values.assign === "true",
    maybeSent: values.maybeSent
      ? values.maybeSent === "true"
      : reason === "provider-error",
    signed: values.name === name && verify(unsigned, signature),
    body: clean(parts.body.replace(/\n$/, ""), BODY_LIMIT),
  };
  if (/^[a-z]/i.test(entry.issue) && entry.issue !== "new") {
    entry.issue = entry.issue.toUpperCase();
  }
  if (entry.job === "create" && !entry.title) {
    const [first, ...rest] = entry.body.split("\n");
    entry.title = oneLine(first, 256);
    entry.body = rest.join("\n").trim();
  }
  const why = problemOf(entry);
  if (why) return unreadable(why);
  if (!entry.signed) return { ...entry, absorbed: "", key: keyOf(entry) };
  return { ...entry, key: entry.key || keyOf(entry) };
}
