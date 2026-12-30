import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

const score = (step, callRate = 50) => parseSidSource(YAML.stringify({
  sidsource: "1.8", title: "Short register step", tempo: 125, call_rate: callRate,
  player: { soft_start: false },
  instruments: {
    lead: { waveform: "pulse", pulse_width: 0.5, adsr: [0, 5, 10, 2], ...(step ? { short_step: step } : {}) },
  },
  voices: [{ id: 1, instrument: "lead", patterns: { a: { length: 4, groove: "C4" } } }],
  timeline: [{ bars: 1, layers: { v1: "a" } }],
}));

for (const [step, register, encoded, setMask] of [
  [{ reg: 0x4567, cycles: 1970 }, 1, 0x45, 255],
  [{ wave: "noise", cycles: 896 }, 4, 0x80, 0xf0],
  [{ pulse_width: 0x321, cycles: 480 }, 3, 3, 15],
]) {
  test(`a temporary ${Object.keys(step)[0]} returns to the ordinary register value on time`, async () => {
    const { bytes } = compileSidSourceBytes(score(step), { format: "sid" });
    const { records, count } = await sharedEngine().trace({ sid: new Uint8Array(bytes), seconds: 1.5, sampleRate: 8000 });
    const spans = [];
    let start;
    for (let i = 0; i < count; i++) {
      const [ , reg, value, cycle ] = records.subarray(4 * i, 4 * i + 4);
      if (reg !== register) continue;
      if ((value & setMask) === encoded) start = cycle;
      else if (start !== undefined) {
        spans.push(cycle - start);
        start = undefined;
      }
    }
    assert.ok(spans.length >= 50, `only ${spans.length} short writes`);
    assert.ok(spans.every((span) => Math.abs(span - step.cycles) <= 50), JSON.stringify([...new Set(spans)]));
  });
}

test("short steps are charged to the player budget and omitted when unused", () => {
  assert.doesNotThrow(() => score({ cycles: 1970, reg: 5000 }));
  const baseline = compileSidSourceBytes(score(), { format: "prg" });
  const stepped = compileSidSourceBytes(score({ cycles: 1970, reg: 5000 }), { format: "prg" });
  assert.ok(stepped.summary.worstCaseCyclesPerCall >= baseline.summary.worstCaseCyclesPerCall + 1970);
  assert.ok(stepped.bytes.length > baseline.bytes.length);
  assert.throws(() => compileSidSourceBytes(score({ cycles: 2500, reg: 5000 }, 400), { format: "prg" }), /use cpu: turbo/);
});
