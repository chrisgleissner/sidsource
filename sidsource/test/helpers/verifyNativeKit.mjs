// Small hand-assembled players and scripted executions for the tests of the native conversion verifier.
import { assemblyToPrg } from "6502-toolkit/assembler";
import { captureExecution } from "../../src/verify/native/execution.ts";

export const PERIOD = 19_656;

/** A machine image whose init routine and play routine are the two assembly texts, each ending in its own `rts`. */
export function image(init, play, extra = {}) {
  const prg = assemblyToPrg(`
* = $1000
  jmp init
  jmp play
init:
${init}
play:
${play}
`);
  return {
    memory: [{ address: 0x1000, data: prg.subarray(2) }, ...(extra.memory ?? [])],
    initAddress: 0x1000, playAddress: 0x1003, clock: "PAL", cyclesPerCall: PERIOD, sidAddresses: [0xd400], bankRegister: 0x37,
    ...extra, ...(extra.memory ? { memory: [{ address: 0x1000, data: prg.subarray(2) }, ...extra.memory] } : {}),
  };
}

export const run = (init, play, extra, options) => captureExecution(image(init, play, extra), options);

/**
 * An execution written down directly: `calls[n]` lists the writes of call `n` as `[register, value, offset?, sid?]`, where
 * `offset` is the distance in cycles from the start of the call. With `loop`, the calls repeat from `loop.start`.
 */
export function script(calls, extra = {}) {
  const first = [0], cycle = [], sid = [], register = [], value = [];
  const period = extra.cyclesPerCall ?? PERIOD;
  calls.forEach((writes, n) => {
    writes.forEach(([reg, v, offset, chip = 0], i) => {
      cycle.push(n * period + (offset ?? 10 * (i + 1)));
      sid.push(chip);
      register.push(reg);
      value.push(v);
    });
    first.push(sid.length);
  });
  return {
    clock: "PAL", frequency: 985_248, cyclesPerCall: period, sidAddresses: [0xd400], calls: calls.length - 1, firstSlot: 1,
    first: Uint32Array.from(first), cycle: Float64Array.from(cycle), sid: Uint8Array.from(sid), register: Uint8Array.from(register),
    value: Uint8Array.from(value), environment: { emulator: { name: "script" } }, ...extra,
  };
}

export const pair = (reference, candidate, alignment = 0, index = 1) => ({ index, alignment, reference, candidate });

/** A note on voice 1: envelope, frequency, pulse width and gate. */
export const NOTE = [[24, 15], [5, 0x22], [6, 0xa9], [0, 0x00], [1, 0x20], [2, 0x00], [3, 0x08], [4, 0x41]];
