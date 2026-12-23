import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeGithub, fakeLinear } from "./fakes.mjs";
import { world as bare } from "./world.mjs";

export { ISSUE_URL, LINEAR_URL } from "./fakes.mjs";
export const PR = "https://github.com/acme/widgets/pull/7";

const FAKES = { github: fakeGithub, linear: fakeLinear };

export function world(adapter = "github", options = {}) {
  const scene = bare(adapter, options);
  const { issue = {} } = options;
  const state =
    adapter === "linear" && issue.state
      ? { ...issue, state: { name: "Custom", ...issue.state } }
      : issue;
  const fake = (FAKES[adapter] ?? fakeGithub)(state);
  scene.answer(fake.answer);
  scene.fake = fake;
  scene.tracker = fake.tracker;
  scene.clone = (name, url) => {
    const git = join(scene.workspace, name, ".git");
    mkdirSync(git, { recursive: true });
    writeFileSync(
      join(git, "config"),
      `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n`,
    );
  };
  scene.approve = async (entry) => {
    const { data } = await scene.run("pending", { entry });
    return scene.run("send", { entry, hash: data.entries[0].hash });
  };
  scene.hold = () => {
    mkdirSync(scene.folder(""), { recursive: true });
    writeFileSync(scene.folder("lock"), String(scene.options.now()));
  };
  return scene;
}
