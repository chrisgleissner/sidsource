import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

const PAL = 985_248;
const RATE = 4000;
const PERIOD = Math.round(PAL / RATE);
const score = (segments, bars = 32) => ({
  sidsource: "1.8", title: "Alternating sample segments", tempo: 120, voices: [],
  samples: { method: "volume_fast", rate: RATE,
    defs: { low: { hex: "24".repeat(200) }, high: { hex: "bd".repeat(200) }, chain: { segments, loop: true } },
    triggers: [{ sample: "chain", bar: 1, length_beats: bars * 4 }],
  },
  timeline: [{ bars }],
});

test("a minute of segmented samples reuses the stored bytes and keeps every NMI across boundaries", { timeout: 120_000 }, async () => {
  const doc = parseSidSource(YAML.stringify(score(["low", "high", "low"])));
  const { bytes } = compileSidSourceBytes(doc, { format: "sid" });
  assert.equal(compileSidSourceToPrg(doc).sampleBytes, 400);
  const { records, count } = await sharedEngine().trace({ sid: new Uint8Array(bytes), seconds: 61, sampleRate: 8000, maxRecords: 1_000_000 });
  let samples = 0, last = 0;
  const patterns = [0x24, 0xbd, 0x24];
  for (let i = 0; i < count; i++) {
    const [ , reg, value, cycle ] = records.subarray(4 * i, 4 * i + 4);
    if (reg !== 24 || ![2, 4, 11, 13].includes(value & 15)) continue;
    const pattern = patterns[Math.floor(samples / 400) % 3];
    assert.equal(value & 15, samples % 2 ? pattern & 15 : pattern >> 4, `sample ${samples}`);
    if (last) assert.ok(cycle - last < PERIOD * 1.5, `sample ${samples} arrived ${cycle - last} cycles after the previous one`);
    samples++;
    last = cycle;
  }
  assert.ok(samples >= 60 * RATE, `received ${samples} sample writes`);
});

test("segmented definitions require existing, nonempty byte-aligned one-shot pieces", () => {
  const missing = score(["low", "unknown"]);
  assert.throws(() => parseSidSource(YAML.stringify(missing)), /segments\[1\].*one-shot/);
  const odd = score(["low", "high"]);
  odd.samples.defs.high.hex = "123";
  assert.throws(() => parseSidSource(YAML.stringify(odd)), /segments\[1\].*even-length/);
});

for (const bits of [4, 8]) {
  test(`the ${bits}-bit oscillator traverses shared segments without losing a sample tick`, async () => {
    const project = score(["low", "high", "low"], 2);
    Object.assign(project.samples, { method: "oscillator", bits });
    const levels = (amount) => ({ levels: Buffer.alloc(129, amount).toString("base64") });
    Object.assign(project.samples.defs, { low: levels(32), high: levels(96) });
    const parsed = parseSidSource(YAML.stringify(project));
    const expectedBytes = bits === 4 ? 130 : 260;
    assert.equal(compileSidSourceToPrg(parsed).sampleBytes, expectedBytes);
    const { bytes } = compileSidSourceBytes(parsed, { format: "sid" });
    const { records, count } = await sharedEngine().trace({ sid: new Uint8Array(bytes), seconds: 0.6, sampleRate: 8000 });
    const writes = [];
    for (let i = 0; i < count; i++) {
      const [ , reg, value, cycle ] = records.subarray(4 * i, 4 * i + 4);
      if (reg === 15 && [32, 96].includes(value)) writes.push({ value, cycle });
    }
    assert.ok(writes.length > 2000);
    assert.ok(writes.some(({ value }) => value === 32));
    assert.ok(writes.some(({ value }) => value === 96));
    assert.ok(Math.max(...writes.slice(1).map(({ cycle }, i) => cycle - writes[i].cycle)) < PERIOD * 2.5);
  });
}

test("recovery pools exact repeated pieces when it saves more memory than the transition code", async () => {
  const mod = await import("../src/reconstruct/oscillatorSamples.js");
  assert.equal(typeof mod.segmentedSampleBlock, "function");
  const part = Uint8Array.from({ length: 512 }, (_, i) => (i ^ i >> 3) & 15);
  const levels = Uint8Array.from(Array.from({ length: 12 }, () => [...part]).flat());
  const pieces = [{ name: "take", at: [0], levels }, { name: "retake", at: [120], levels }];
  for (const voice of [undefined, 3]) {
    const shared = mod.segmentedSampleBlock(pieces, 4000, 1, 1800, voice);
    assert.ok(shared);
    assert.ok(shared.bytes < 1800);
    assert.deepEqual(shared.block.defs.take.segments, shared.block.defs.retake.segments);
    assert.equal(shared.block.defs.take.segments.length > 1, true);
    const doc = parseSidSource(YAML.stringify({
      sidsource: "1.8", title: "Recovered sequence", tempo: 120, voices: [],
      samples: shared.block, timeline: [{ bars: 4 }],
    }));
    assert.ok(compileSidSourceToPrg(doc).sampleBytes < 1800);
  }
});
