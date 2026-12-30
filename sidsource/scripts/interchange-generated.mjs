#!/usr/bin/env node
// Checks generated interchange cases: the seeds from `--from` that fall to this shard.
//
//   node sidwave/scripts/interchange-generated.mjs --from 0 --count 10000 --shard 0/10 --out failures.json
//
// The output file holds the settings, the number of cases run and every failure with its seed and shrunk definition. It
// is rewritten after every failure and every 100 cases. The exit status is 1 when a case failed. All four players must be
// present, because the format of a seed depends on the list of formats.
import fs from "node:fs";
import { parseArgs } from "node:util";
import { register } from "tsx/esm/api";

register();
const { values } = parseArgs({
  options: { from: { type: "string", default: "0" }, count: { type: "string", default: "100" }, shard: { type: "string", default: "0/1" }, out: { type: "string" } },
});
const [shard, shards] = values.shard.split("/").map(Number);
const from = Number(values.from), count = Number(values.count);
if (![from, count, shard, shards].every(Number.isInteger) || !(shard >= 0 && shard < shards)) {
  console.error("usage: interchange-generated.mjs [--from <seed>] [--count <cases>] [--shard <i>/<n>] [--out <file>]");
  process.exit(2);
}
const { available, checkSeed } = await import("../test/corpus/checkCase.mjs");
const { FORMAT_IDS } = await import("../test/corpus/formats.mjs");
const formats = available();
if (formats.length !== FORMAT_IDS.length) {
  console.error(`interchange-generated: only the players of ${formats.join(", ") || "no format"} are present`);
  process.exit(2);
}
const report = { from, count, shard: values.shard, checked: 0, failures: [] };
const save = () => values.out && fs.writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
for (let seed = from; seed < from + count; seed++) {
  if (seed % shards !== shard) continue;
  const result = await checkSeed(seed, { formats });
  report.checked++;
  if (result.failure) {
    report.failures.push(result);
    console.log(`seed ${seed}: ${result.failure.kind} (${result.format}${result.target ? ` to ${result.target}` : ""}): ${result.failure.message.split("\n")[0]}`);
  }
  if (result.failure || report.checked % 100 === 0) save();
}
save();
console.log(`${report.checked} cases, ${report.failures.length} failures`);
process.exit(report.failures.length ? 1 : 0);
