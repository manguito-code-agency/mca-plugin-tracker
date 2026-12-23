import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Refusal } from "./errors.mjs";
import { createOnce, lstat, readSmall } from "./files.mjs";

const KEY_FILE = "tracker.key";
const KEY = /^[0-9a-f]{64}$/;

function assertPrivate(path, { uid, forbidden, fix }) {
  const stat = lstat(path);
  if (stat?.isSymbolicLink()) {
    throw new Refusal(`${path} is a link; put the real file or folder there`);
  }
  if (uid === undefined) return;
  if (stat.uid !== uid) {
    throw new Refusal(`${path} belongs to another user; delete it`);
  }
  if ((stat.mode & forbidden) !== 0) {
    throw new Refusal(`${path} is open to other users; run: ${fix} "${path}"`);
  }
}

export function signer({ configDir, workspace, uid = process.getuid?.() }) {
  let key = null;

  const load = () => {
    if (key !== null) return key;
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    assertPrivate(configDir, { uid, forbidden: 0o022, fix: "chmod go-w" });
    const path = join(configDir, KEY_FILE);
    createOnce(path, randomBytes(32).toString("hex"));
    assertPrivate(path, { uid, forbidden: 0o077, fix: "chmod 600" });
    const text = readSmall(path, 256)?.trim() ?? "";
    if (!KEY.test(text)) {
      throw new Refusal(`the signing key ${path} is unusable; delete it`);
    }
    key = Buffer.from(text, "hex");
    return key;
  };

  const sign = (text) =>
    createHmac("sha256", load())
      .update(`${realpathSync(workspace)}\0${text}`)
      .digest("hex");

  return {
    sign,
    verify(text, signature) {
      if (!KEY.test(signature ?? "")) return false;
      return timingSafeEqual(Buffer.from(sign(text)), Buffer.from(signature));
    },
  };
}
