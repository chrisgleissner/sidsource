// `sidsource replica` renders every SID of a tune with its own chip model. The scores are written for this test.
import test from "#test/runner";
import assert from "#test/assert";
import { assemblyToPrgDetailed } from "6502-toolkit/assembler";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { parseSidFile, writeSidFile } from "../src/sidFile.js";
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

function cutoffProbe(cutoff, { sidModels, secondSidAddress, thirdSidAddress }, sid = thirdSidAddress ?? secondSidAddress) {
  const store = (register) => `sta $${(sid + register).toString(16)}`;
  const { prg, symbols } = assemblyToPrgDetailed(`.org $1000
init:
  lda #0
  sta $d418
  ${store(5)}
  lda #31
  ${store(24)}
  lda #1
  ${store(23)}
  lda #${cutoff >> 3}
  ${store(22)}
  lda #32
  ${store(1)}
  lda #240
  ${store(6)}
  lda #33
  ${store(4)}
  rts
play:
  rts
`, { loadAddress: 0x1000 });
  return { bytes: writeSidFile({
    magic: "PSID", version: thirdSidAddress ? 4 : 3, clock: "PAL", sidModels, secondSidAddress, thirdSidAddress,
    loadAddress: 0x1000, initAddress: symbols.get("init"), playAddress: symbols.get("play"),
    songs: 1, startSong: 1, speed: 0, name: "", author: "", released: "", payload: prg.subarray(2),
  }) };
}

test("a version 4 third SID uses its own model slot when there is no second SID", async () => {
  const engine = sharedEngine();
  const renderedModels = [];
  const audioEngine = { ...engine, render(request) {
    renderedModels.push(parseSidFile(request.sid).sidModels);
    return engine.render(request);
  } };
  const original = cutoffProbe(128, { thirdSidAddress: 0xd440, sidModels: ["8580", "unknown", "6581"] });
  const replica = cutoffProbe(144, { thirdSidAddress: 0xd440, sidModels: ["8580", "unknown", "8580"] });
  const { report } = await judgeReplica(original, replica, { seconds: 0.6, engine, audioEngine });
  assert.deepEqual(renderedModels.slice(0, 2), Array(2).fill(["8580", "unknown", "6581"]));
  assert.ok(!report.differences.some(({ class: kind }) => kind === "cutoff"));
});

test("a shared third SID keeps its model when the replica omits an unused second SID", async () => {
  const engine = sharedEngine();
  const renderedModels = [];
  const audioEngine = { ...engine, render(request) {
    renderedModels.push(parseSidFile(request.sid).sidModels);
    return engine.render(request);
  } };
  const original = cutoffProbe(128, { secondSidAddress: 0xd420, thirdSidAddress: 0xd440, sidModels: ["8580", "8580", "6581"] });
  const replica = cutoffProbe(128, { thirdSidAddress: 0xd440, sidModels: ["8580", "unknown", "6581"] });
  const { report } = await judgeReplica(original, replica, { seconds: 0.6, engine, audioEngine });
  assert.deepEqual({ model: renderedModels[1][2], verdict: report.verdict }, { model: "6581", verdict: "transparent" });
});

test("an unspecified second SID uses the first SID's 6581 cutoff curve", async () => {
  const engine = sharedEngine();
  const judge = async (model) => {
    const header = { secondSidAddress: 0xd420, sidModels: ["6581", model, "unknown"] };
    const { report } = await judgeReplica(cutoffProbe(128, header), cutoffProbe(144, header),
      { seconds: 0.6, engine, audioEngine: engine, registersOnly: true });
    return report.verdict;
  };
  assert.equal(await judge("unknown"), "transparent");
  assert.equal(await judge("8580"), "audible");
});

test("the SIDs that play are paired before an unused SID with the same address", async () => {
  const engine = sharedEngine();
  const original = cutoffProbe(128, { secondSidAddress: 0xd420, thirdSidAddress: 0xd440, sidModels: ["8580", "6581", "8580"] });
  const replica = cutoffProbe(128, { secondSidAddress: 0xd460, thirdSidAddress: 0xd420, sidModels: ["8580", "6581", "8580"] });
  const renderedModels = [];
  const audioEngine = { ...engine, render(request) {
    renderedModels.push(parseSidFile(request.sid).sidModels);
    return engine.render(request);
  } };
  const { report } = await judgeReplica(original, replica, { seconds: 0.6, engine, audioEngine });
  assert.deepEqual({
    models: renderedModels[1],
    verdict: report.verdict,
  }, { models: ["8580", "6581", "8580"], verdict: "identical" });
});

test("the same parts on SIDs at other addresses are identical", async () => {
  const engine = sharedEngine();
  const parts = (...addresses) => compiled(`
sidsource: "1.8"
title: "Three SIDs"
tempo: 125
sids:
${["$D400", ...addresses].map((address, n) => `  - { id: s${n}, address: "${address}", model: "8580" }`).join("\n")}
instruments:
  lead: { waveform: "saw", adsr: [0, 6, 10, 4] }
voices:
${["C4 E4", "G3 B3", "D5 A4"].map((notes, n) => `  - { id: ${3 * n + 1}, instrument: lead, patterns: { a: { length: 2, groove: "${notes}" } } }`).join("\n")}
timeline:
  - { section: "Main", bars: 1, layers: { v1: a, v4: a, v7: a } }
`);
  for (const addresses of [["$D440", "$D460"], ["$D440", "$D420"]]) {
    const { report } = await judgeReplica({ bytes: parts("$D420", "$D440") }, { bytes: parts(...addresses) }, { seconds: 1.5, engine, audioEngine: engine });
    assert.deepEqual([report.verdict, report.score], ["identical", 100], addresses.join());
  }
});

test("writes to different addresses are distinct when D420 and D440 swap file positions", async () => {
  const engine = sharedEngine();
  const original = cutoffProbe(128, { secondSidAddress: 0xd420, thirdSidAddress: 0xd440, sidModels: ["8580", "6581", "8580"] }, 0xd420);
  const replica = cutoffProbe(128, { secondSidAddress: 0xd440, thirdSidAddress: 0xd420, sidModels: ["8580", "8580", "6581"] }, 0xd440);
  const { report } = await judgeReplica(original, replica, { seconds: 0.6, engine, audioEngine: engine, registersOnly: true });
  assert.notEqual(report.verdict, "identical");
});
