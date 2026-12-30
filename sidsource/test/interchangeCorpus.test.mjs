// The corpus of minimal tracker projects (test/corpus): every case is written by the encoders of the tests, played by the
// player of its editor and read by the project reader of the verifier. Running all of them takes minutes, so by default
// every third project of each format runs; SIDSOURCE_INTERCHANGE_FULL=1, as in the nightly workflow, runs all.
import test from "#test/runner";
import assert from "node:assert/strict";
import { CASES } from "./corpus/cases.mjs";
import { corpus, encode } from "./corpus/build.mjs";
import { horizonOf, judge, play, readProject } from "./corpus/check.mjs";
import { FORMATS, FORMAT_IDS } from "./corpus/formats.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const CATEGORIES = ["notes", "pitch", "waveforms", "modulation", "envelopes", "wavetables", "pulse", "filters", "timing", "structure", "samples", "multi-sid", "metadata", "boundaries"];

const STEP = process.env.SIDSOURCE_INTERCHANGE_FULL === "1" ? 1 : 3;

const missing = (format, needs) => skipUnless(FORMATS[format].variable, FORMATS[format][needs](), `the tools for ${format} are not available`);

test("the corpus has a case in every category and at least 200 projects without third-party tools", () => {
  assert.deepEqual([...new Set(CASES.map((c) => c.category))], CATEGORIES);
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length, "the ids are unique");
  assert.ok(corpus(["goattracker", "sidwizard"]).length >= 200);
});

test("a case has the same bytes every time it is built", () => {
  const bytes = () => corpus(["goattracker", "sidwizard"]).map((c) => c.bytes);
  assert.deepEqual(bytes(), bytes());
});

test("the check fails when the player does something else than the definition says", { skip: missing("goattracker", "plays") }, async () => {
  const { build, expect } = CASES.find((c) => c.id === "notes/chromatic");
  const spec = build();
  const { bytes } = encode("goattracker", spec);
  const { states } = await play("goattracker", bytes, horizonOf(spec, expect));
  assert.deepEqual(judge(spec, expect, states), []);
  spec.patterns[0][2].n++;
  assert.match(judge(spec, expect, states).join(), /voice 1 plays 48,49,50/);
});

for (const format of FORMAT_IDS) {
  test(`the ${format} projects of the corpus are read completely and play what their definitions say`, { skip: missing(format, "plays"), timeout: 300_000 }, async () => {
    const failures = [];
    const cases = corpus([format]);
    assert.ok(cases.length >= 100, `${cases.length} cases`);
    for (const c of cases.filter((_, i) => i % STEP === 0)) {
      const found = readProject(format, c.spec, c.bytes);
      const { states } = await play(format, c.bytes, horizonOf(c.spec, c.expect));
      found.push(...judge(c.spec, c.expect, states));
      if (found.length) failures.push(`${c.id}: ${found.join("; ")}`);
    }
    assert.deepEqual(failures, []);
  });
}
