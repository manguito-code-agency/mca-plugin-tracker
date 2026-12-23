import { setup } from "../lib/check.mjs";

process.exitCode = await setup((line) => console.log(line));
