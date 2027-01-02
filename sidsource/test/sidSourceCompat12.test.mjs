import test from "#test/runner";
import assert from "#test/assert";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";

// SHA-256 of the PRG compiled from each example as shipped with c64bridge 1.3.2 (SIDSource 1.2), without and with
// looping. Release 0.13.0 changed the headers of these files to sidsource: 1.7 and nothing else, and the bytes did not
// change. The files under fixtures/sidsource-1.2 are frozen copies of
// data/sound/examples at that release, so the pin survives a rewrite of the live examples.
// stereo_echo, ultisid_orchestra and wall_of_sid have the bytes of the first release after 0.18.1: their filter tables run
// on a SID without filter.owner, and the player no longer switches such a filter off at a release or hard restart.
// stereo_echo was recorded again: its section filter offsets now also act on the filter tables of the SID without
// filter.owner.
// chiptune_drive, drum_and_bass, stereo_echo, ultisid_orchestra and wall_of_sid were recorded again: their pulse tables
// with reset: false no longer stop at a written hard restart.
const EXPECTED = {
  "acid_line.yaml": ["2414600aecb44fd93ae4fda044f097a2d926f40be3a6f6df33cf94db6bcd2819", "2414600aecb44fd93ae4fda044f097a2d926f40be3a6f6df33cf94db6bcd2819"],
  "ambient_filter.yaml": ["0bc79375688350badc79ee4edf4833ccbfff3b913bd9ecde15caa1245b025ce4", "609bac2cddd44065dacdd502cb7d2149ac000849fa6293dea86c0b7a2f991b4f"],
  "arp_ballad.yaml": ["d49809782792deb939d9bf6e72f1d1855a8dc7170aaf1000e42bcf150fff98b6", "d49809782792deb939d9bf6e72f1d1855a8dc7170aaf1000e42bcf150fff98b6"],
  "chamber_waltz.yaml": ["649e702d028024f8843eea73f6993f0c2591e5ad4eda8cdb1878a8d5f750f168", "649e702d028024f8843eea73f6993f0c2591e5ad4eda8cdb1878a8d5f750f168"],
  "chiptune_drive.yaml": ["a90a081495b31c0ec228d1f6658747f41899aaa58d5f5d31db6a08a098e01699", "a90a081495b31c0ec228d1f6658747f41899aaa58d5f5d31db6a08a098e01699"],
  "digi_groove.yaml": ["a0cd76e6ea8460af63aab7bbe9cda27d1a4c0d3d5d293d078aa7c57af7f7df95", "a0cd76e6ea8460af63aab7bbe9cda27d1a4c0d3d5d293d078aa7c57af7f7df95"],
  "drum_and_bass.yaml": ["284f84304fa48363d1f1839c0faecab0e172b684ce030efeb4c967c7f3e2820c", "284f84304fa48363d1f1839c0faecab0e172b684ce030efeb4c967c7f3e2820c"],
  "funk_bass.yaml": ["a2db313eb381adfe34d3ac4e76c735bd50d091f64a490ee7b9557d2aa4654107", "a2db313eb381adfe34d3ac4e76c735bd50d091f64a490ee7b9557d2aa4654107"],
  "metal_sync.yaml": ["b78a0cdbb4b222c087a9609d5b01abeb5cf10de28cb9f9355791fd2d25ca4d83", "b78a0cdbb4b222c087a9609d5b01abeb5cf10de28cb9f9355791fd2d25ca4d83"],
  "stereo_echo.yaml": ["58b018296b2217177615fc103f4610706891546611923c4611f81eb7ea719f91", "58b018296b2217177615fc103f4610706891546611923c4611f81eb7ea719f91"],
  "title_fanfare.yaml": ["d09817664c79bee541399040c302748ae84f534a289ac8ccef7e8aba899c1b78", "d09817664c79bee541399040c302748ae84f534a289ac8ccef7e8aba899c1b78"],
  "ultisid_orchestra.yaml": ["249cf396aa40e0ac8daf88293ff1f38fe2f8aacd5a1a3e99e222a8e33ca11fd6", "249cf396aa40e0ac8daf88293ff1f38fe2f8aacd5a1a3e99e222a8e33ca11fd6"],
  "wall_of_sid.yaml": ["dcadc7cc7ebd1015c8ac22c512f1e5c2dd730018d52fa587cfccb27bf8e02b3d", "dcadc7cc7ebd1015c8ac22c512f1e5c2dd730018d52fa587cfccb27bf8e02b3d"],
};

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "sidsource-1.2");
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

test("the frozen example copies are exactly the pinned files", () => {
  assert.deepEqual(fs.readdirSync(dir).filter((file) => file.endsWith(".yaml")).sort(), Object.keys(EXPECTED).sort());
});

for (const [file, [once, looped]] of Object.entries(EXPECTED)) {
  test(`example ${file} keeps its pinned PRG bytes with and without looping`, () => {
    const doc = parseSidSource(fs.readFileSync(path.join(dir, file), "utf8"));
    assert.equal(sha(compileSidSourceToPrg(doc, { loop: false }).prg), once);
    assert.equal(sha(compileSidSourceToPrg(doc, { loop: true }).prg), looped);
  });
}
