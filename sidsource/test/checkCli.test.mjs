// `sidwave check`: the report and the limits of a build, through the command line.
import test from "#test/runner";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli.ts";
import { convert } from "../src/interchange/convert.ts";
import { BASE, sng } from "./helpers/projectKit.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const BIN = fileURLToPath(new URL("../bin/sidsource.js", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-check-"));
const write = (name, bytes) => { const file = path.join(dir, name); fs.writeFileSync(file, bytes); return file; };
const { GT2RELOC: _gt, ...bare } = process.env;
/** Runs the command in this process, with the result in the form of spawnSync. */
async function run(args, env = bare) {
  let stdout = "", stderr = "";
  const status = await runCli(["check", ...args], { cwd: dir, env, out: (t) => { stdout += t; }, err: (t) => { stderr += t; }, outBytes: () => {} });
  return { status, stdout, stderr };
}
const score = fileURLToPath(new URL("./fixtures/convert/chiptune-drive.yaml", import.meta.url));

test("check reports the game build of a score and fails a broken limit with exit code 5", async () => {
  const report = await run([score, "--json"]);
  assert.equal(report.status, 0, report.stderr);
  const { result } = JSON.parse(report.stdout);
  assert.ok(result.bytes.value > 1000 && result.peakCycles.value > 100, report.stdout);
  assert.ok(result.estimatedWorstCycles.value >= result.peakCycles.value);
  assert.match(result.estimatedWorstCycles.note, /not a measurement/);
  assert.deepEqual(result.loadRanges.value.map((r) => r.start), [0x1000]);
  assert.deepEqual(result.sidAddresses.value, [0xd400]);
  assert.deepEqual(result.zeroPage.value, [{ start: 0xfb, end: 0xff }]);

  const { bytes, peakCycles } = result;
  const met = await run([score, "--max-bytes", String(bytes.value), "--max-cycles", String(peakCycles.value)]);
  assert.equal(met.status, 0, met.stdout);
  const broken = await run([score, "--max-bytes", String(bytes.value - 1), "--max-cycles", String(peakCycles.value - 1)]);
  assert.equal(broken.status, 5, broken.stdout);
  assert.ok(broken.stdout.includes(`FAILED: ${bytes.value} bytes in memory exceeds the limit of ${bytes.value - 1} by 1`), broken.stdout);
  assert.ok(broken.stdout.includes(`FAILED: ${peakCycles.value} measured peak cycles per call exceeds the limit of ${peakCycles.value - 1} by 1`), broken.stdout);
});

test("check does not pass a limit on a value it cannot determine", async () => {
  const song = write("a.sng", sng(BASE()));
  const none = await run([song]);
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /measured peak\s+unknown: the native player is not available \(player-unavailable: GT2RELOC/);
  const limited = await run([song, "--max-cycles", "100000", "--json"]);
  assert.equal(limited.status, 6, limited.stdout);
  const { ok, result } = JSON.parse(limited.stdout);
  assert.equal(ok, false);
  assert.equal(result.limits[0].result, "unknown");

  // The size of a SID-Wizard export is not determined, with or without the tools.
  const swm = write("a.swm", (await convert(sng(BASE()), { inputName: "a.sng", to: "sidwizard" })).output);
  const size = await run([swm, "--max-bytes", "100000"]);
  assert.equal(size.status, 6, size.stdout);
  assert.match(size.stdout, /cannot be checked: (the size of a packed SID-Wizard export|the native player)/);
});

test("check rejects a missing file, another binary and a limit that is not a number", async () => {
  assert.equal((await run(["missing.sng"])).status, 3);
  assert.equal((await run([write("noise.bin", Uint8Array.from([0, 1, 2, 3]))])).status, 3);
  assert.equal((await run([score, "--max-bytes", "4k"])).status, 2);
});

const relocator = toolPath("GT2RELOC");
test("check measures a GoatTracker song in the player that gt2reloc builds",
  { skip: skipUnless("GT2RELOC", Boolean(relocator) && fs.existsSync(relocator), "gt2reloc is not available") }, async () => {
    const song = write("b.sng", sng(BASE()));
    const env = { ...bare, GT2RELOC: relocator };
    const out = await run([song, "--json", "--max-bytes", "100000", "--max-cycles", "100000"], env);
    assert.equal(out.status, 0, out.stdout);
    const { result } = JSON.parse(out.stdout);
    assert.ok(result.bytes.value > 100 && result.peakCycles.value > 0 && result.zeroPage.value.length > 0, out.stdout);
    assert.equal((await run([song, "--max-cycles", String(result.peakCycles.value - 1)], env)).status, 5);
  });

test("the program file starts check", () => {
  const out = spawnSync(process.execPath, [BIN, "check", score, "--max-bytes", "1"], { cwd: dir, env: bare, encoding: "utf8" });
  assert.equal(out.status, 5, out.stderr);
});
