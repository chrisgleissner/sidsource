// What the tests of the native adapters read from an execution.
import assert from "node:assert/strict";
import { captureExecution, callWrites } from "../../src/verify/native/execution.ts";
import { compareRegister } from "../../src/verify/native/compareRegister.ts";
import { compareMusical } from "../../src/verify/native/compareMusical.ts";

/** The SID registers after each call (0 is init), and the calls at which a voice sets its gate. */
export function play(subtune, calls) {
  const run = captureExecution(subtune.image);
  assert.equal(run.failure, undefined);
  const sids = subtune.image.sidAddresses.length;
  const state = new Uint8Array(sids * 25);
  const registers = [], gateOns = Array.from({ length: sids * 3 }, () => []);
  for (let call = 0; call <= calls; call++) {
    const { from, to } = callWrites(run, call);
    for (let i = from; i < to; i++) {
      const at = run.sid[i] * 25 + run.register[i];
      if (run.register[i] < 21 && run.register[i] % 7 === 4 && run.value[i] & 1 && !(state[at] & 1)) gateOns[run.sid[i] * 3 + Math.floor(run.register[i] / 7)].push(call);
      state[at] = run.value[i];
    }
    registers.push(state.slice());
  }
  return { run, registers, gateOns };
}

/** The pitch of a voice as a MIDI note number on a PAL machine. */
export const midiNote = (registers, voice) => {
  const at = Math.floor(voice / 3) * 25 + (voice % 3) * 7;
  return Math.round(12 * Math.log2(((registers[at] | (registers[at + 1] << 8)) * 985248) / 16777216 / 440) + 69);
};

/** Compares a project with itself, loaded twice; returns both results. */
export function compareSelf(first, second) {
  const pairs = first.subtunes.map((s, i) => ({ index: i + 1, alignment: 0, reference: captureExecution(s.image), candidate: captureExecution(second.subtunes[i].image) }));
  for (const pair of pairs) assert.deepEqual(pair.reference, pair.candidate, "two loads give equal executions");
  const windows = { reference: first.subtunes[0].restartWindow, candidate: second.subtunes[0].restartWindow };
  return { register: compareRegister(pairs), musical: compareMusical(pairs, { restartWindows: windows }), runs: pairs.map((p) => p.reference) };
}
