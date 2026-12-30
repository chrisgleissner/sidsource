// The generated interchange cases: seeds reproduce, failing definitions shrink, and a fixed sample is checked. The nightly
// workflow checks many more seeds with scripts/interchange-generated.mjs.
import test from "#test/runner";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { available, checkSeed, failureOf } from "./corpus/checkCase.mjs";
import { FORMATS, FORMAT_IDS } from "./corpus/formats.mjs";
import { FEATURE_NAMES, generate } from "./corpus/generator.mjs";
import { shrink, smaller } from "./corpus/shrink.mjs";
import { instrument, pattern, row, song } from "./corpus/spec.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const PLAIN = ["goattracker", "sidwizard"];
const SAMPLE = 32;
const script = fileURLToPath(new URL("../scripts/interchange-case.mjs", import.meta.url));
const allTools = () => skipUnless(FORMAT_IDS.map((f) => FORMATS[f].variable), available().length === FORMAT_IDS.length, "not all four native players are available");

test("the same seed gives the same definition and bytes, and seeds reach every feature", () => {
  const seen = new Set();
  for (let seed = 0; seed < 300; seed++) {
    const first = generate(seed, PLAIN);
    assert.deepEqual(generate(seed, PLAIN), first, `seed ${seed}`);
    for (const name of first.features) seen.add(name);
  }
  assert.deepEqual([...seen].sort(), [...FEATURE_NAMES].sort());
});

test("a failing definition shrinks to the part that fails", async () => {
  const spec = song({
    instruments: [instrument(), instrument({ name: "second", pulse: [{ set: 0x800 }] })],
    patterns: [pattern(16, { 0: row(48, 0), 4: row(52, 1), 8: row(55, 1) }), pattern(16, { 2: row(60, 0) })],
    voices: [[{ p: 0 }, { p: 1, t: 3 }], [{ p: 1 }]], tempo: 4,
  });
  const fails = (s) => s.patterns.flat().some((cell) => cell.n === 55);
  const { spec: small } = await shrink(spec, fails);
  assert.ok(fails(small));
  assert.equal(small.patterns.flat().filter((cell) => cell.n !== undefined).length, 1);
  assert.equal(small.instruments.length, 1);
  assert.equal(small.tempo, 6);
  for (const next of smaller(small)) assert.ok(!next || !fails(next) || JSON.stringify(next) === JSON.stringify(small));
});

test("a definition that the player does not play as written is reported as a native failure", { skip: skipUnless("GT2RELOC", FORMATS.goattracker.plays(), "no gt2reloc") }, async () => {
  const spec = song({ patterns: [pattern(8, { 0: row(48, 0), 4: row(52, 0) })], voices: [[{ p: 0 }]] });
  assert.equal(await failureOf("goattracker", spec, {}, []), undefined);
  const failure = await failureOf("goattracker", spec, { has: [{ reg: "ctrl", value: 0x81 }] }, []);
  assert.equal(failure.kind, "native");
});

test("the rerun script reproduces a seed", { skip: allTools(), timeout: 120_000 }, () => {
  const run = () => JSON.parse(execFileSync(process.execPath, [script, "--seed", "3"], { encoding: "utf8" }));
  const first = run();
  assert.equal(first.failure, undefined, first.failure?.message);
  assert.equal(first.sha256, createHash("sha256").update(generate(3, first.formats).bytes).digest("hex"));
  assert.deepEqual(run(), first);
});

test(`the first ${SAMPLE} seeds neither crash nor vary`, { skip: allTools(), timeout: 300_000 }, async () => {
  const failures = [];
  for (let seed = 0; seed < SAMPLE; seed++) {
    const { failure, format, target } = await checkSeed(seed, { shrinkBudget: 0 });
    if (failure) failures.push(`seed ${seed} (${format} to ${target}): ${failure.kind}: ${failure.message}`);
  }
  assert.deepEqual(failures, []);
});
