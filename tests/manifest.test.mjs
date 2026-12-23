import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./helpers/genericity-patterns.mjs";

const kit = resolve(
  process.env.MCA_KIT_DIR ?? join(root, "..", "..", "manguito-code-agency"),
);
const library = join(kit, "payload/core/lib/plugins/manifest.mjs");
const skip = existsSync(library) ? false : "set MCA_KIT_DIR to a kit checkout";

test("the kit accepts mca-plugin.json", { skip }, async () => {
  const { parseManifest } = await import(pathToFileURL(library).href);
  const parsed = parseManifest(readFileSync(join(root, "mca-plugin.json")));
  assert.equal(parsed.reason, undefined);
  assert.equal(parsed.ok, true);
});

test("package.json and mca-plugin.json carry one version", () => {
  const version = (file) =>
    JSON.parse(readFileSync(join(root, file), "utf8")).version;
  assert.equal(version("mca-plugin.json"), version("package.json"));
});
