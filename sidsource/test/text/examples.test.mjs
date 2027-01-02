// Every example score of the repository: text > meaning > text > meaning gives an equal meaning, and both texts give the
// same registers in SIDSource's player for the whole song. An example that does not is listed here with its cause.
import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import path from "node:path";
import { confinedReadOptions } from "../../src/sidSourceOps.ts";
import { assertSame, roundTrip } from "./kit.mjs";

const root = path.join(import.meta.dirname, "../../data/sound/examples");
const files = fs.readdirSync(root, { recursive: true }).map(String)
  .filter((name) => name.endsWith(".yaml") && !name.startsWith(path.join("learn", "libs"))).sort();

const NOT_EQUAL = {
  // CIA2 digis: no place in a Meaning. The player of these scores also needs the CIA, which this test does not emulate.
  "digi_groove.yaml": "CIA2 digis",
  "sidewalk_cypher.yaml": "CIA2 digis",
};

// Two parts of about equal work.
const part = Number(process.env.TEXT_PART ?? -1);

for (const [i, name] of files.entries()) {
  if (part >= 0 && i % 2 !== part) continue;
  test(`example ${name}`, () => {
    const file = path.join(root, name);
    const text = fs.readFileSync(file, "utf8");
    const read = confinedReadOptions(path.dirname(file), [], file);
    if (NOT_EQUAL[name]) {
      const { written } = roundTrip(text, read);
      assert.ok(written.losses.some((loss) => loss.code === NOT_EQUAL[name]), name);
      return;
    }
    const { stats } = assertSame(text, { read });
    assert.ok(stats.longest <= 120, `${name}: a line of ${stats.longest} columns`);
    assert.ok(stats.lines <= 1000 * stats.sids, `${name}: ${stats.lines} lines`);
  });
}

test("the examples that are not compared still exist", () => {
  for (const name of Object.keys(NOT_EQUAL)) assert.ok(files.includes(name), name);
});
