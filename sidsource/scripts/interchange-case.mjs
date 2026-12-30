#!/usr/bin/env node
// Reruns the generated interchange case of one seed and, when it fails, prints the smallest definition that still fails.
//
//   node sidwave/scripts/interchange-case.mjs --seed 42 [--shrink 400]
//
// The result is one JSON object on standard output; the exit status is 1 for a failure.
import { parseArgs } from "node:util";
import { register } from "tsx/esm/api";

register();
const { values } = parseArgs({ options: { seed: { type: "string" }, shrink: { type: "string", default: "400" } } });
if (!/^\d+$/.test(values.seed ?? "")) {
  console.error("usage: interchange-case.mjs --seed <number> [--shrink <definitions to try>]");
  process.exit(2);
}
const { available, checkSeed } = await import("../test/corpus/checkCase.mjs");
const formats = available();
const result = await checkSeed(Number(values.seed), { formats, shrinkBudget: Number(values.shrink) });
const { generate } = await import("../test/corpus/generator.mjs");
const { createHash } = await import("node:crypto");
const made = generate(result.seed, formats);
console.log(JSON.stringify({ ...result, formats, sha256: createHash("sha256").update(made.bytes).digest("hex"), definition: result.definition ?? made.spec }, null, 2));
process.exit(result.failure ? 1 : 0);
