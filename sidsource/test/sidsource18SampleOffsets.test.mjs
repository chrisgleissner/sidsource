import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

const PAL = 985_248;
const score = (method, offsets) => ({
  sidsource: "1.8", title: "Sample offset probe", tempo: 120, voices: [],
  samples: { method, rate: 4000,
    defs: { hit: method === "oscillator" ? { synth: { osc: "sine", freq: 240, ms: 25 } } : { hex: "4c".repeat(50) } },
    triggers: [15, 35, 55, 75].map((at, i) => ({ sample: "hit", at: [at], ...offsets[i] })),
  },
  timeline: [{ bars: 1 }],
});
const parse = (raw) => parseSidSource(YAML.stringify(raw));

async function starts(doc, method) {
  const { bytes } = compileSidSourceBytes(doc, { format: "sid" });
  const { records, count, originCycle } = await sharedEngine().trace({ sid: new Uint8Array(bytes), seconds: 1.8, sampleRate: 8000 });
  const onsets = [];
  let last = 0;
  for (let i = 0; i < count; i++) {
    const [ , reg, value, clock ] = records.subarray(4 * i, 4 * i + 4);
    const cycle = clock - originCycle;
    if (cycle < 100_000) continue;
    const sample = method === "oscillator" ? reg === 18 && value === 1 : reg === 24 && [4, 12].includes(value & 15);
    if (!sample) continue;
    if (cycle - last > 100_000) onsets.push(cycle);
    last = cycle;
  }
  return onsets;
}

for (const method of ["volume_fast", "oscillator"]) {
  test(`${method} starts the same recording at offsets 0, 5, 10 and 15 ms`, async () => {
    const ordinary = parse(score(method, []));
    const displaced = parse(score(method, [{ offset_ms: 0 }, { offset_ms: 5 }, { offset_cycles: 9852 }, { offset_ms: 15 }]));
    assert.equal(compileSidSourceToPrg(ordinary).sampleBytes, compileSidSourceToPrg(displaced).sampleBytes);
    const a = await starts(ordinary, method), b = await starts(displaced, method);
    assert.equal(a.length, 4);
    assert.equal(b.length, 4);
    for (const [i, ms] of [0, 5, 10, 15].entries()) {
      const delta = 1000 * (b[i] - a[i]) / PAL;
      assert.ok(Math.abs(delta - ms) < 0.2, `${ms} ms offset measured ${delta.toFixed(3)} ms`);
    }
  });
}

test("offset triggers cannot cross the next call or provide competing units", () => {
  assert.throws(() => parse(score("volume_fast", [{ offset_ms: 1, offset_cycles: 500 }])), /either offset_ms or offset_cycles/);
  assert.throws(() => compileSidSourceToPrg(parse(score("volume_fast", [{ offset_ms: 21 }]))), /offset must fit/);
});

for (const voice of [undefined, 2]) {
  test(`recovery stores offsets for separated ${voice === undefined ? "volume" : "oscillator"} samples`, async () => {
    const { recoverSamples } = await import("../src/reconstruct/oscillatorSamples.js");
    const period = 246, callCycles = 19680;
    const length = 80 * 100;
    const cycles = Float64Array.from({ length }, (_, i) => i * period);
    const rest = voice === undefined ? 15 : 128;
    const values = new Uint8Array(length).fill(rest);
    for (const call of [10, 30, 50]) {
      const offset = call === 10 ? 20 : call === 30 ? 40 : 60;
      for (let i = 0; i < 150; i++) values[call * 80 + offset + i] = voice === undefined ? 3 + (i % 11) : 32 + (i * 13 % 140);
    }
    const recovered = recoverSamples({ cycles, values, period, voice, sid: 0, rest }, PAL, callCycles, (cycle) => cycle / callCycles, 50000, Infinity, new Map(), true);
    assert.ok(recovered);
    const actual = recovered.block.triggers.filter(({ offset_cycles }) => offset_cycles).map(({ offset_cycles }) => offset_cycles);
    assert.ok(actual.length >= 2, JSON.stringify(recovered.block.triggers));
    assert.doesNotThrow(() => compileSidSourceBytes(parse({
      sidsource: "1.8", title: "Recovered sample offsets", tempo: 120, voices: [],
      samples: recovered.block, timeline: [{ bars: 2 }],
    }), { format: "sid" }));
  });
}

for (const method of ["volume_fast", "oscillator"]) {
  test(`${method} delays a segmented one-shot and still advances to its second part`, async () => {
    const original = score(method, []);
    const clip = original.samples.defs.hit;
    original.samples.defs = { a: clip, b: clip, hit: { segments: ["a", "b"] } };
    const shifted = structuredClone(original);
    shifted.samples.triggers[1].offset_ms = 10;
    const a = await starts(parse(original), method), b = await starts(parse(shifted), method);
    assert.equal(a.length, 4);
    assert.equal(b.length, 4);
    assert.ok(Math.abs((b[1] - a[1]) / PAL - 0.01) < 0.0002);
  });
}
