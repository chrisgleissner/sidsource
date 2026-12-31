#!/usr/bin/env node
// Prepare the same listening material for every participant. Output includes the scoring reports for the organizer.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.argv.length !== 3) throw new Error("usage: node scripts/prepare-abx.mjs OUTPUT_DIRECTORY");
const output = resolve(process.argv[2]);
mkdirSync(output, { recursive: true });
const cli = fileURLToPath(new URL("../sidsource/bin/sidsource.js", import.meta.url));
const score = fileURLToPath(new URL("../sidsource/test/fixtures/listening/study.yaml", import.meta.url));
const text = readFileSync(score, "utf8");
const run = (...args) => {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: output, encoding: "utf8" });
  if (result.error) throw result.error;
  // An audible verdict is an expected nonzero exit for replica. It still has a complete report.
  if (result.status !== 0 && !(args[0] === "replica" && result.stdout && JSON.parse(result.stdout).result?.report)) {
    throw new Error(result.stderr || result.stdout || `SIDSource exited with ${result.status}`);
  }
  return result.stdout;
};
run("compile", score, "--format", "sid", "-o", "original.sid");
for (const [index, [pair, before, after]] of [
  ["quiet-note", "A3 - E4 G4", "A3 - E4 F4"],
  ["filter-small", "cutoff: 500", "cutoff: 506"],
  ["dense-percussion", "C4 - D4 D4", "C4 - - D4"],
  ["sample-decay", "ms: 115", "ms: 65"],
].entries()) {
  // The page that a participant opens must not name the change.
  const page = `listening-${"abcd"[index]}.html`;
  if (text.split(before).length !== 2) throw new Error(`expected one source edit for ${pair}`);
  const edited = `${pair}.yaml`;
  writeFileSync(resolve(output, edited), text.replace(before, after));
  const report = run("replica", "--json", "original.sid", edited, "--seconds", "15", "--abx", page);
  writeFileSync(resolve(output, `${pair}.json`), report);
  console.log(`${page}: ${pair}`);
}
