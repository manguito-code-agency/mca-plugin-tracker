import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "./helpers/genericity-patterns.mjs";

const NAME = "manguito-code-agency";
const LIBRARY = "payload/core/lib/plugins/manifest.mjs";
const kits = process.env.MCA_KIT_DIR
  ? [resolve(process.env.MCA_KIT_DIR)]
  : [join(root, "..", NAME), join(root, "..", "..", NAME)];
const library = kits
  .map((kit) => join(kit, LIBRARY))
  .find((path) => existsSync(path));
const skip = library ? false : "set MCA_KIT_DIR to a kit checkout";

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

test("install picks a usual tracker and starts the setup", () => {
  const manifest = JSON.parse(
    readFileSync(join(root, "mca-plugin.json"), "utf8"),
  );
  const adapter = manifest.requires.find((item) => item.key === "adapter");
  assert.equal(manifest.afterInstall, "setup");
  assert.equal(manifest.minKit, "0.3.8");
  assert.equal(adapter.default, "github");
  assert.deepEqual(Object.keys(adapter.labels), adapter.choices);
});
