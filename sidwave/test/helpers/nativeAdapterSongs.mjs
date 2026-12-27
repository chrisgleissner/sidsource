// What the tests of the native adapters share: original scores, the notes an execution starts, and self-comparisons.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import yaml from "yaml";
import { captureExecution } from "../../src/verify/native/execution.ts";
import { compareMusical } from "../../src/verify/native/compareMusical.ts";
import { compareRegister } from "../../src/verify/native/compareRegister.ts";
import { SIDS } from "./stereoScore.mjs";

/** Quarter notes of each voice; at 125.3114 BPM on PAL a quarter is 24 frames. */
export const NOTES = [["C4", "E4", "G4", "C5"], ["A3", "C4", "E4", "A4"], ["F3", "A3", "C4", "F4"]];
export const NOTE_FRAMES = 24;
const SEMITONES = { C: 0, E: 4, F: 5, G: 7, A: 9 };
export const midiOf = (name) => 12 * (Number(name[1]) + 1) + SEMITONES[name[0]];

/** A looping score of one bar for three voices, or six with `chips` 2 (the second SID plays the same notes an octave up). */
export function score(chips = 1) {
  const voices = Array.from({ length: chips * 3 }, (_, v) => ({
    id: v + 1, instrument: "lead",
    patterns: { a: { length: 1, bars: 1, groove: NOTES[v % 3].map((n) => (v > 2 ? n[0] + (Number(n[1]) + 1) : n)).join(" ") } },
  }));
  return yaml.stringify({
    sidwave: 1.7, title: "Adapter", tempo: 125.3114,
    ...(chips > 1 ? { sids: SIDS.slice(0, chips) } : {}),
    instruments: { lead: { waveform: "pulse", adsr: [0, 8, 8, 0], pulse_width: 2048 } },
    voices, timeline: [{ section: "one", bars: 1, layers: Object.fromEntries(voices.map((v) => [`v${v.id}`, "a"])) }],
  });
}

/**
 * Gate-ons of each voice in the calls 1 to `calls`: the call, and the MIDI note nearest to the frequency `lag` calls
 * later, because the player of CheeseCutter writes the frequency one video frame after it opens the gate.
 */
export function gateOns(run, calls, lag) {
  const registers = new Uint8Array(run.sidAddresses.length * 32);
  const states = [];
  for (let call = 0; call <= calls + lag; call++) {
    for (let i = run.first[call]; i < run.first[call + 1]; i++) registers[run.sid[i] * 32 + run.register[i]] = run.value[i];
    states.push(registers.slice());
  }
  return Array.from({ length: run.sidAddresses.length * 3 }, (_, v) => {
    const at = Math.floor(v / 3) * 32 + (v % 3) * 7;
    const notes = [];
    for (let call = 1; call <= calls; call++) {
      if (!(states[call][at + 4] & 1) || states[call - 1][at + 4] & 1) continue;
      const hertz = ((states[call + lag][at] | (states[call + lag][at + 1] << 8)) * run.frequency) / 2 ** 24;
      notes.push({ call, midi: Math.round(69 + 12 * Math.log2(hertz / 440)) });
    }
    return notes;
  });
}

export const capture = (subtune) => {
  const run = captureExecution(subtune.image);
  assert.equal(run.failure, undefined, run.failure?.message);
  return run;
};

/** The first bar of each voice starts its notes on the calls the project defines. */
export function assertBar(subtune, expected) {
  const multiplier = subtune.startupCalls / 4;
  const step = NOTE_FRAMES * multiplier;
  const voices = gateOns(capture(subtune), subtune.startupCalls + 4 * step, multiplier);
  assert.deepEqual(voices, expected.map((notes) => notes.map((midi, i) => ({ call: subtune.startupCalls + 1 + i * step, midi }))));
}

/** Two loads give equal executions, and the project against itself passes both checks over a complete horizon. */
export function assertRepeatable(load) {
  const first = load(), second = load();
  const pairs = first.subtunes.map((subtune, index) => {
    const reference = capture(subtune), candidate = capture(second.subtunes[index]);
    assert.ok(isDeepStrictEqual(reference, candidate), `subtune ${index + 1} differs between two loads`);
    assert.ok(reference.loop, `subtune ${index + 1}: the state does not recur`);
    return { index: index + 1, reference, candidate, alignment: 0 };
  });
  const windows = { reference: first.subtunes[0].restartWindow, candidate: second.subtunes[0].restartWindow };
  for (const result of [compareRegister(pairs), compareMusical(pairs, { restartWindows: windows })]) {
    assert.equal(result.status, "PASS", result.message);
    assert.ok(result.subtunes.every((s) => s.horizon.complete));
  }
}
