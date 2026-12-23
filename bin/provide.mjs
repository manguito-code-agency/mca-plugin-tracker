import { Refusal } from "../lib/errors.mjs";
import { readInput, reply } from "../lib/kit.mjs";
import { provide } from "../lib/provide.mjs";

async function main() {
  try {
    const request = await readInput(process.stdin);
    return await provide(process.argv[2], request);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return reply.refused(error.message);
  }
}

process.stdout.write(`${JSON.stringify(await main())}\n`);
