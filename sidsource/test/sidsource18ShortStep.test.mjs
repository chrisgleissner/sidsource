import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";
import { Cpu6502 } from "../src/sidSourceEmulator.js";
import { traceDocument } from "../src/compose/trace.js";
import { PlayerTrace } from "../src/play/live/trace.js";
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

// The player waits on a CIA timer. The two emulators that trace it have none and run the wait as the time of its latch.
test("the traces of a short step return, write the value for its time and write the ordinary value again", () => {
  const doc = score({ wave: "noise", cycles: 1970 });
  const traced = traceDocument(doc, { calls: 3 });
  const control = [...traced.writes.subarray(traced.starts[1], traced.starts[2])].filter((write) => write >>> 8 === 4).map((write) => write & 255);
  // Pulse with gate, noise with gate, pulse with gate.
  assert.deepEqual(control, [0x41, 0x81, 0x41]);
  const { events, starts } = new PlayerTrace(compileSidSourceBytes(doc, { format: "sid" }).bytes, "PAL").log(3);
  const timed = [];
  for (let i = starts[1]; i < starts[2]; i += 2) if (events[i + 1] >>> 8 === 0xd404) timed.push([events[i], events[i + 1] & 255]);
  assert.deepEqual(timed.map(([, value]) => value), [0x41, 0x81, 0x41]);
  // Between the two writes lie the latch of the timer and the instructions around the wait.
  assert.ok(Math.abs(timed[2][0] - timed[1][0] - 1970) <= 50, `${timed[2][0] - timed[1][0]} cycles`);
});

test("short steps are charged to the player budget and omitted when unused", () => {
  assert.doesNotThrow(() => score({ cycles: 1970, reg: 5000 }));
  const baseline = compileSidSourceBytes(score(), { format: "prg" });
  const stepped = compileSidSourceBytes(score({ cycles: 1970, reg: 5000 }), { format: "prg" });
  assert.ok(stepped.summary.worstCaseCyclesPerCall >= baseline.summary.worstCaseCyclesPerCall + 1970);
  assert.ok(stepped.bytes.length > baseline.bytes.length);
  assert.throws(() => compileSidSourceBytes(score({ cycles: 2500, reg: 5000 }, 400), { format: "prg" }), /use cpu: turbo/);
});

test("a second init of a play-once score still restores the screen at its end", () => {
  const compiled = compileSidSourceToPrg(score({ cycles: 500, reg: 5000 }), { loop: false });
  const memory = new Uint8Array(0x10000);
  memory.set(compiled.prg.subarray(2), compiled.loadAddress);
  memory[1] = 0x37;
  memory[0xd011] = 0x1b;
  // The emulated CIA never ends the wait for its timer: skip the branch back.
  for (let i = compiled.loadAddress; i < compiled.endAddress; i++) {
    if (memory[i] === 0xad && memory[i + 1] === 0x0e && memory[i + 2] === 0xdd && memory[i + 3] === 0x4a && memory[i + 4] === 0xb0) memory.fill(0xea, i + 4, i + 6);
  }
  const cpu = new Cpu6502(memory);
  for (const inits of [1, 2]) {
    memory[0xd011] = 0x1b;
    for (let i = 0; i < inits; i++) cpu.call(compiled.initAddress);
    assert.equal(memory[0xd011], 0x0b, "the screen is off while the song plays");
    for (let i = 0; i <= compiled.totalFrames + 4; i++) cpu.call(compiled.playAddress);
    assert.equal(memory[0xd011], 0x1b, `screen on again after ${inits} init call(s)`);
  }
});
