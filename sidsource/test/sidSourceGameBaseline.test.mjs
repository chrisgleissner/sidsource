import test from "#test/runner";
import assert from "#test/assert";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceToPrg, compileSidSourceToSid } from "../src/sidSourceCompiler.js";
import { SIDSOURCE_SCORE_RESOURCES } from "../src/sidSourceExamples.js";
import { readSidSourceExample17 } from "./helpers/examples17.mjs";

// SHA-256 of the PRG (looping and play-once) and of the PSID of 13 bundled examples, computed on origin/main
// before the S4a game build existed (fixtures/sidsource-s4a/example-hashes.json). A score that cannot be written
// in a format records the error message. The game build must not change any of these bytes. fuer_elise was recorded
// too, as a SIDSource 1.0 score; it has since been ported to 1.7, so its recorded bytes were removed from the fixture.
// The bytes of ultisid_orchestra and wall_of_sid were recorded again after 0.18.1, because the player no longer switches
// the filter off at a release or hard restart.
// Examples with a pulse table with reset: false and a written hard restart were recorded again when the table stopped
// freezing there.
// The PSIDs were recorded with the header credits of the former name, so the test asks for those.
const fixture = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "sidsource-s4a", "example-hashes.json"), "utf8"));
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const attempt = (fn) => { try { return fn(); } catch (error) { return `error: ${error.message}`; } };

// game_songs was added after the fixture was recorded.
const RECORDED = SIDSOURCE_SCORE_RESOURCES.filter(({ name }) => name !== "game_songs" && name !== "fuer_elise");

test("the fixture covers the 13 examples it recorded", () => {
  assert.equal(RECORDED.length, 13);
  assert.deepEqual(Object.keys(fixture).sort(), RECORDED.map(({ name }) => name).sort());
});

for (const { name } of RECORDED) {
  test(`example ${name} keeps its PRG and PSID bytes`, () => {
    const doc = () => parseSidSource(readSidSourceExample17(name));
    assert.equal(attempt(() => sha(compileSidSourceToPrg(doc()).prg)), fixture[name].prg);
    assert.equal(attempt(() => sha(compileSidSourceToPrg(doc(), { loop: false }).prg)), fixture[name].prgNoLoop);
    assert.equal(attempt(() => { const d = doc(); return sha(compileSidSourceToSid(d, compileSidSourceToPrg(d).prg, { historicalHeaderCredits: true }).sid); }), fixture[name].sid);
  });
}
