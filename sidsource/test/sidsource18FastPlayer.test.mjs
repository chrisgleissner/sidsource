import YAML from "yaml";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";
import { Cpu6502 } from "../src/sidSourceEmulator.js";

const score = (callRate, channels) => YAML.stringify({
  sidsource: "1.8", tempo: 75, call_rate: callRate, player: { soft_start: false },
  sids: [{ id: "left", address: "$D400" }, { id: "right", address: "$D500" }],
  instruments: {
    sweep: { waveform: "pulse", pulse_width: 0.5, adsr: [0, 0, 12, 0],
      pulsetable: { steps: [{ add: 16, calls: 48 }, { add: -16, calls: 48 }], loop: 0 } },
  },
  voices: channels.map((id, i) => ({
    id, instrument: "sweep",
    patterns: { p: { length: 4, groove: [i % 2 ? "E3" : "C3"] } },
  })),
  timeline: [{ section: "Pulse sweeps", bars: 1, layers: Object.fromEntries(channels.map((id) => [`v${id}`, "p"])) }],
});

function player(callRate, channels) {
  const parsed = parseSidSource(score(callRate, channels));
  const compiled = compileSidSourceToPrg(parsed, { loop: true });
  const { prg, initAddress, playAddress } = compiled;
  const memory = new Uint8Array(65536);
  memory.set(prg.subarray(2), prg[0] | prg[1] << 8);
  memory[1] = 0x37;
  const cpu = new Cpu6502(memory);
  cpu.call(initAddress);
  return { cpu, memory, playAddress };
}

test("a two-SID player accepts an explicit 800 Hz call rate at 1 MHz", () => {
  assert.doesNotThrow(() => player(800, [1, 4]));
  assert.throws(() => parseSidSource(score(801, [1, 4])), /800/);
});

test("six pulse sweeps compile without turbo and keep changing for a minute at 400 Hz", () => {
  const { cpu, memory, playAddress } = player(400, [1, 2, 3, 4, 5, 6]);
  const addresses = [0xd402, 0xd409, 0xd410, 0xd502, 0xd509, 0xd510];
  const previous = addresses.map((address) => memory[address]);
  const changes = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 60 * 400; i += 1) {
    cpu.call(playAddress);
    addresses.forEach((address, voice) => {
      const value = memory[address];
      if (value !== previous[voice]) changes[voice] += 1;
      previous[voice] = value;
    });
  }
  assert.ok(changes.every((count) => count > 23_000), JSON.stringify(changes));
});
