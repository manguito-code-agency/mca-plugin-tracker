import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const selfFiles = [
  "tests/genericity.test.mjs",
  "tests/helpers/genericity-patterns.mjs",
];
export const localFile = join(root, "tests", "genericity.local.txt");

const emailAllowlist = [
  /@example\.(com|org|net)$/i,
  /@users\.noreply\.github\.com$/i,
  /^noreply@anthropic\.com$/i,
];

export const genericPatterns = [
  { name: "macOS home path", regex: /\/Users\/[A-Za-z0-9._-]+/i },
  { name: "Linux home path", regex: /\/home\/[A-Za-z0-9._-]+/i },
  {
    name: "GitHub token",
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/,
  },
  { name: "npm token", regex: /\bnpm_[A-Za-z0-9]{30,}/ },
  { name: "AWS access key", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    name: "private key header",
    regex: /-{5}BEGIN (?:[A-Z]+ )*PRIVATE KEY-{5}/,
  },
];

const emailRegex =
  /\b[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}\b/g;

export function loadLocalPatterns() {
  if (!existsSync(localFile)) return [];
  return readFileSync(localFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ name: `local: ${line}`, regex: new RegExp(line, "i") }));
}

export function findMatches(text) {
  const hits = [];
  for (const { name, regex } of [...genericPatterns, ...loadLocalPatterns()]) {
    if (regex.test(text)) hits.push(name);
  }
  for (const email of text.match(emailRegex) ?? []) {
    if (!emailAllowlist.some((allowed) => allowed.test(email)))
      hits.push(`email: ${email}`);
  }
  return hits;
}
