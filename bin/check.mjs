import { test } from "../lib/check.mjs";

process.exitCode = await test((line) => console.log(line));
