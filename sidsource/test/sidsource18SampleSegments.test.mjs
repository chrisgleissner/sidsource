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

for (const loop of [false, true]) {
  test(`oscillator segments of a ${loop ? "looping" : "one-shot"} chain fade out only where a sound ends`, () => {
    // A square wave of 100 samples, cut into halves of 50. The cuts share the loudness of the recording.
    const source = { synth: { osc: "square", freq: 500, ms: 25 } };
    const chain = { segments: ["a", "b"], ...(loop ? { loop } : {}) };
    const project = { sidsource: "1.8", title: "Seams", tempo: 120, voices: [], timeline: [{ bars: 4 }],
      samples: { method: "oscillator", rate: RATE, defs: { whole: source, a: { ...source, start_ms: 0, end_ms: 12.5 }, b: { ...source, start_ms: 12.5, end_ms: 25 }, chain },
        triggers: [{ sample: "chain", bar: 1, ...(loop ? { length_beats: 1 } : {}) }, { sample: "whole", bar: 2 }] } };
    const values = (defs) => {
      const compiled = compileSidSourceToPrg(parseSidSource(YAML.stringify({ ...project, samples: { ...project.samples, ...defs } })));
      return compiled.sampleBytes;
    };
    const parsed = parseSidSource(YAML.stringify(project));
    // Without the unsplit sample, which is stored whether or not it is triggered and would hide what the parts store.
    const { whole: _whole, ...defs } = project.samples.defs;
    const { prg } = compileSidSourceToPrg(parseSidSource(YAML.stringify({ ...project, samples: { ...project.samples, defs, triggers: project.samples.triggers.slice(0, 1) } })));
    const data = (name) => parsed.samples.defs.get(name).data.subarray(0, -1);
    const stored = (part) => Buffer.from(prg).includes(Buffer.from(part));
    // In the unsplit sample only the last 32 values fade, so its first 50 are what the first part has to play.
    const seam = [...data("whole").subarray(0, 50)];
    assert.ok(stored(seam), "the first part is stored without a fade");
    assert.ok(!stored(data("a")), "and its faded values are not needed");
    assert.equal(stored(data("b")), !loop, "the last part fades only when the chain ends there");
    // Playing a part on its own needs both: the faded values, and those that go on into the next part.
    const alone = values({ triggers: [...project.samples.triggers, { sample: "a", bar: 3 }] });
    assert.equal(alone, values({}) + 51);
  });
}

test("the parts of a cut oscillator recording keep the zero level of the whole", () => {
  // 25 ms of a 50 Hz sine are one and a quarter waves, so the mean of each part is far from that of the recording.
  const source = { synth: { osc: "sine", freq: 50, ms: 100 } };
  const cuts = [0, 1, 2, 3].map((i) => [`p${i}`, { ...source, start_ms: 25 * i, end_ms: 25 * (i + 1) }]);
  const { samples } = parseSidSource(YAML.stringify({ sidsource: "1.8", title: "Offset parts", tempo: 120, voices: [], timeline: [{ bars: 4 }],
    samples: { method: "oscillator", rate: RATE, defs: { whole: source, ...Object.fromEntries(cuts) }, triggers: [{ sample: "whole", bar: 1 }] } }));
  const values = (data) => [...data.subarray(0, -1)];
  const whole = values(samples.defs.get("whole").data);
  // Only the last part ends where the recording does, and fades with it.
  cuts.forEach(([name], i) => {
    const part = samples.defs.get(name);
    assert.deepEqual(values(i < 3 ? part.unfaded : part.data), whole.slice(100 * i, i < 3 ? 100 * (i + 1) : whole.length), name);
  });
});
