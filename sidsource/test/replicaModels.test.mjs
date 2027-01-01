// `sidsource replica` renders every SID of a tune with its own chip model. The scores are written for this test.
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { judgeReplica } from "../src/replica/replica.js";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

// A note on an 8580 and a sample in the volume register of a second SID, which a 6581 plays much louder.
const score = (first, second) => `
sidsource: "1.8"
title: "Two models"
tempo: 125
sids:
  - { id: music, address: "$D400", model: "${first}" }
  - { id: pcm, address: "$D420", model: "${second}" }
instruments:
  lead: { waveform: "saw", adsr: [0, 6, 10, 4] }
voices:
  - { id: 1, instrument: lead, patterns: { a: { length: 1, groove: "C4 E4 G4 C5" } } }
samples:
  method: volume_fast
  rate: 4000
  defs:
    hit: { synth: { osc: sine, freq: 160, to: 48, ms: 200, gain: 0.9 } }
  triggers:
    - { sid: pcm, sample: hit, at_beat: [{ bar: 1, beat: 2 }, { bar: 1, beat: 4 }] }
timeline:
  - { section: "Main", bars: 1, layers: { v1: a } }
`;
const compiled = (text) => new Uint8Array(compileSidSourceBytes(parseSidSource(text), { format: "sid" }).bytes);

const distance = (a, b) => Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0) / a.length);

test("each SID is rendered with the model that the file names for it", async () => {
  const engine = sharedEngine(), audioEngine = createLibsidplayfpEngine({ emulation: "residfp" });
  for (const [first, second] of [["8580", "6581"], ["6581", "8580"]]) {
    const sid = compiled(score(first, second));
    const { original, replica } = await judgeReplica({ bytes: sid }, { bytes: sid }, { seconds: 1, engine, audioEngine });
    const render = async (model) => (await audioEngine.render({ sid, clock: "PAL", seconds: 2.5, sampleRate: 44_100, ...(model ? { model } : {}) })).samples.subarray(0, original.length);
    const own = await render(), forced = await render(first);
    const apart = distance(own, forced);
    assert.ok(apart > 100, `the two models must sound different for this test to tell: ${apart}`);
    for (const heard of [original, replica]) assert.ok(distance(heard, own) < apart / 10, `${first} beside ${second}: ${distance(heard, own)} from its own models, ${distance(heard, forced)} from ${first} for both`);
  }
});
