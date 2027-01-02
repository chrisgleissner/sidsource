// `sidsource replica` says "identical" only when the two programs play the same: the same SID register writes at the same
// cycles, on chips that neither file names differently. The scores are written for this test.
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { judgeReplica } from "../src/replica/replica.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

const score = ({ ms = 115, freq = 160, model = "6581" } = {}) => `
sidsource: "1.8"
title: "Identical"
tempo: 125
sids:
  - { id: music, address: "$D400", model: "8580" }
  - { id: pcm, address: "$D420", model: "${model}" }
instruments:
  lead: { waveform: "saw", adsr: [0, 6, 10, 4] }
voices:
  - { id: 1, instrument: lead, patterns: { a: { length: 1, groove: "C4 E4 G4 C5" } } }
samples:
  method: volume_fast
  rate: 4000
  defs:
    hit: { synth: { osc: sine, freq: ${freq}, to: 48, ms: ${ms}, gain: 0.9 } }
  triggers:
    - { sid: pcm, sample: hit, at_beat: [{ bar: 1, beat: 2 }, { bar: 1, beat: 4 }] }
timeline:
  - { section: "Main", bars: 1, layers: { v1: a } }
`;
const input = (change) => ({ bytes: new Uint8Array(compileSidSourceBytes(parseSidSource(score(change)), { format: "sid" }).bytes) });
const verdict = async (change) => {
  const engine = sharedEngine();
  return (await judgeReplica(input(), input(change), { seconds: 2, engine, audioEngine: engine, registersOnly: true })).report.verdict;
};

test("the same program is identical", async () => {
  assert.equal(await verdict({}), "identical");
});

// The end of the longer sample is faint, and the values of samples are not compared one by one: neither gives a difference.
for (const [name, change] of [["a sample that ends 15 ms earlier", { ms: 100 }], ["a sample of another pitch and the same length", { freq: 170 }], ["another chip model in the header", { model: "8580" }]]) {
  test(`${name} is not identical`, async () => {
    assert.equal(await verdict(change), "transparent");
  });
}

for (const offset of [0, 128]) {
  test(`rendering preserves a Buffer at offset ${offset} and its conflicting model`, async () => {
    const engine = sharedEngine();
    const { bytes } = input({ model: "8580" });
    const backing = Buffer.alloc(offset + bytes.length, 0x55);
    const view = backing.subarray(offset);
    view.set(bytes);
    const before = Buffer.from(backing);
    const { report } = await judgeReplica(input(), { bytes: view }, { seconds: 0.5, engine, audioEngine: engine });
    assert.deepEqual({ bytesPreserved: backing.equals(before), verdict: report.verdict },
      { bytesPreserved: true, verdict: "transparent" });
  });
}
