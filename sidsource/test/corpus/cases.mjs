// The corpus: one feature per case, in the categories of the SID feature test suite. A case is built at test time for
// every format that can express it; the encoder of a format that cannot throws `Unsupported`.
import { C4, instrument as ins, pattern, row, song } from "./spec.mjs";

const LEAD = 0x21;
const wave = (w, extra = {}) => ins({ wave: [{ w, s: 0 }], ...extra });
const pulsed = (pulse, extra = {}) => ins({ wave: [{ w: 0x41, s: 0 }], pulse, ...extra });
/** A four-note line on voice 1, a note every four rows of sixteen. */
const RIFF = () => pattern(16, { 0: row(C4, 0), 4: row(C4 + 4, 0), 8: row(C4 + 7, 0), 12: row(C4 + 12, 0) });
const BASS = () => pattern(16, { 0: row(C4 - 24, 0), 8: row(C4 - 17, 0) });
const HELD = (i = 0, extra = {}) => pattern(16, { 0: row(C4, i, extra) });
const one = (instruments, patterns, extra = {}) => song({ instruments, patterns, voices: [[{ p: 0 }]], ...extra });
const riff = (instrument, extra) => one([instrument], [RIFF()], extra);
const held = (instrument, extra) => one([instrument], [HELD()], extra);
/** A held note with an effect on every row from the second on. */
const effect = (fx, instrument = ins()) => one([instrument], [pattern(16, Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, i ? { fx } : row(C4, 0)])))]);
const filtered = (filter, voices = 1, extra = {}) => {
  const mask = (1 << voices) - 1;
  const steps = filter.map((s) => (s.set ? { set: { mode: 1, res: 8, mask, cutoff: 0x40, ...s.set } } : s));
  return song({ instruments: [ins({ filter: steps, ...extra })], patterns: [RIFF()], voices: Array.from({ length: voices }, () => [{ p: 0 }]) });
};
const rows = (notes, length = notes.length) => pattern(length, Object.fromEntries(notes.map((n, i) => [i, n === null ? {} : n === "off" ? { n } : row(n, 0)])));

const list = [];
const add = (category, id, build, expect = {}, formats) => list.push({ category, id: `${category}/${id}`, build, expect, ...(formats ? { formats } : {}) });

// Notes
add("notes", "short", () => one([ins()], [rows([48, "off", 52, "off", 55, "off", 60, "off"])]), { gaps: [{ calls: [12, 12, 12] }] });
add("notes", "long", () => one([ins()], [pattern(32, { 0: row(48, 0) })], { voices: [[{ p: 0 }, { p: 0 }]] }), { atLeast: 1 });
add("notes", "rests", () => one([ins()], [rows([48, "off", null, null, 52, "off", null, null])]), { atLeast: 3 });
add("notes", "tie", () => one([ins()], [pattern(16, { 0: row(48, 0), 4: row(55, undefined, { tie: true }) })]), { atLeast: 1, gateOns: [{ count: 3 }], calls: 250, moves: [{ reg: "freq", up: 1 }] });
add("notes", "legato", () => one([ins()], [pattern(16, { 0: row(48, 0), 3: row(50, undefined, { tie: true }), 6: row(52, undefined, { tie: true }), 9: row(53, undefined, { tie: true }) })]), { atLeast: 1 });
add("notes", "release", () => one([ins({ sr: 0xab })], [pattern(16, { 0: row(48, 0), 6: row("off") })]), { atLeast: 1, sequence: [{ reg: "ctrl", values: [1, 0], mask: 1 }] });
add("notes", "repeated", () => one([ins()], [rows([48, 48, 48, 48, 48, 48, 48, 48])]), { gaps: [{ calls: [6, 6, 6] }] });
add("notes", "note-off-then-note", () => one([ins()], [rows([48, null, "off", 48, null, "off", 50, "off"])]), {});
add("notes", "low", () => one([ins()], [rows([12, null, 14, null, 16, null, 17, null])]), {});
add("notes", "high", () => one([ins()], [rows([84, null, 86, null, 88, null, 89, null])]), {});
add("notes", "without-instrument-column", () => one([ins()], [pattern(16, { 0: row(48, 0), 4: row(52), 8: row(55), 12: row(60) })]), {});
add("notes", "chromatic", () => one([ins()], [rows(Array.from({ length: 16 }, (_, i) => 48 + i))]), {});
add("notes", "off-beat", () => one([ins()], [pattern(16, { 1: row(48, 0), 6: row(52, 0), 11: row(55, 0), 14: row(60, 0) })]), {});

// Pitch
const table = (steps, waveLoop) => ins({ wave: steps, ...(waveLoop === undefined ? {} : { waveLoop }) });
add("pitch", "absolute", () => held(table([{ w: LEAD, abs: 72 }])), { notes: false, has: [{ reg: "freq", value: 0x4500, mask: 0xff00 }] });
add("pitch", "arpeggio-up", () => held(table([{ w: LEAD, s: 0 }, { w: LEAD, s: 4 }, { w: LEAD, s: 7 }], 0)), { notes: false, moves: [{ reg: "freq", up: 8, down: 3 }] });
add("pitch", "arpeggio-down", () => held(table([{ w: LEAD, s: 0 }, { w: LEAD, s: -5 }, { w: LEAD, s: -12 }], 0)), { notes: false, moves: [{ reg: "freq", up: 3, down: 8 }] });
add("pitch", "octave-jump", () => held(table([{ w: LEAD, s: 12 }, { w: LEAD, s: 0 }], 0)), { notes: false, moves: [{ reg: "freq", up: 8, down: 8 }] });
add("pitch", "slide-up", () => effect({ t: "up", v: 0x40 }), { notes: false, moves: [{ reg: "freq", up: 20 }] });
add("pitch", "slide-down", () => effect({ t: "down", v: 0x40 }), { notes: false, moves: [{ reg: "freq", down: 20 }] });
add("pitch", "slide-fast", () => effect({ t: "up", v: 0x200 }), { notes: false, moves: [{ reg: "freq", up: 20 }] });
add("pitch", "portamento", () => one([ins()], [pattern(16, { 0: row(48, 0), 4: row(60, undefined, { fx: { t: "porta", v: 0x80 } }), 5: { fx: { t: "porta", v: 0x80 } }, 6: { fx: { t: "porta", v: 0x80 } }, 7: { fx: { t: "porta", v: 0x80 } } })]), { notes: false, moves: [{ reg: "freq", up: 5 }] });
add("pitch", "vibrato-command", () => effect({ t: "vibrato", speed: 3, depth: 4 }), { notes: false, moves: [{ reg: "freq", up: 4, down: 4 }] });
add("pitch", "vibrato-wide", () => effect({ t: "vibrato", speed: 6, depth: 2 }), { notes: false, moves: [{ reg: "freq", up: 4, down: 4 }] });
add("pitch", "vibrato-instrument", () => held(ins({ vibrato: { speed: 3, depth: 4, delay: 4 } })), { notes: false, moves: [{ reg: "freq", up: 4, down: 4 }] });

// Waveforms
for (const [id, w] of [["triangle", 0x11], ["sawtooth", 0x21], ["pulse", 0x41], ["noise", 0x81], ["triangle-sawtooth", 0x31], ["pulse-triangle", 0x51], ["pulse-sawtooth", 0x61], ["pulse-sawtooth-triangle", 0x71]]) {
  add("waveforms", id, () => riff(w & 0x40 ? pulsed([{ set: 0x800 }], { wave: [{ w, s: 0 }] }) : wave(w)), { has: [{ reg: "ctrl", value: w }], ...(w === 0x81 ? { notes: false } : {}) });
}
add("waveforms", "change-in-table", () => riff(table([{ w: 0x81, s: 0 }, { w: 0x41, s: 0 }, { w: 0x11, s: 0 }])), { sequence: [{ reg: "ctrl", values: [0x81, 0x41, 0x11] }] });
add("waveforms", "command", () => effect({ t: "waveform", v: 0x11 }), { has: [{ reg: "ctrl", value: 0x11 }], atLeast: 1 });

// Modulation
const modulated = (w, source) => song({ instruments: [wave(w), wave(0x11, { name: "source" })], patterns: [RIFF(), pattern(16, { 0: row(C4 - 12, 1), 8: row(C4 - 5, 1) })], voices: source === 2 ? [[{ p: 0 }], [], [{ p: 1 }]] : [[{ p: 1 }], [{ p: 0 }]] });
add("modulation", "ring", () => modulated(0x15, 2), { has: [{ reg: "ctrl", value: 0x15 }] });
add("modulation", "sync", () => modulated(0x23, 2), { has: [{ reg: "ctrl", value: 0x23 }] });
add("modulation", "ring-voice-2", () => modulated(0x15, 0), { has: [{ voice: 1, reg: "ctrl", value: 0x15 }] });
add("modulation", "sync-voice-2", () => modulated(0x23, 0), { has: [{ voice: 1, reg: "ctrl", value: 0x23 }] });
add("modulation", "ring-and-sync", () => modulated(0x17, 2), { has: [{ reg: "ctrl", value: 0x17 }] });
add("modulation", "ring-toggled", () => riff(table([{ w: 0x15, s: 0 }, { w: 0x11, s: 0 }], 0)), { moves: [{ reg: "ctrl", up: 4, down: 4 }] });
add("modulation", "test-bit", () => riff(table([{ w: 0x19, s: 0 }, { w: 0x11, s: 0 }, { w: 0x21, s: 0 }])), { sequence: [{ reg: "ctrl", values: [0x19, 0x11, 0x21] }] });
add("modulation", "test-bit-held", () => held(wave(0x49, { pulse: [{ set: 0x800 }] })), { has: [{ reg: "ctrl", value: 0x49 }], notes: false });

// Envelopes
for (const [id, ad, sr] of [["attack", 0xa0, 0xf0], ["decay", 0x0b, 0x00], ["sustain", 0x00, 0x50], ["release", 0x00, 0xfb], ["slowest", 0xff, 0xff], ["instant", 0x00, 0xf0], ["organ", 0x00, 0xf9], ["pluck", 0x08, 0x08]]) {
  add("envelopes", id, () => riff(ins({ ad, sr })), { has: [{ reg: "ad", value: ad }, { reg: "sr", value: sr }] });
}
add("envelopes", "hard-restart", () => one([ins({ hardRestart: true })], [rows([48, null, 52, null, 55, null, 60, null])]), { has: [{ reg: "ad", value: 9 }] });
add("envelopes", "no-hard-restart", () => one([ins({ hardRestart: false })], [rows([48, null, 52, null, 55, null, 60, null])]), { notes: false, moves: [{ reg: "freq", up: 3 }] });
add("envelopes", "rapid-retrigger", () => one([ins()], [rows([48, 60, 48, 60, 48, 60, 48, 60])], { tempo: 3 }), { gaps: [{ calls: [3, 3, 3, 3] }] });
add("envelopes", "two-instruments", () => one([ins(), ins({ name: "second", ad: 0x42, sr: 0x86 })], [pattern(16, { 0: row(48, 0), 4: row(52, 1), 8: row(55, 0), 12: row(60, 1) })]), { sequence: [{ reg: "ad", values: [0x09, 0x42] }] });
add("envelopes", "attack-decay-command", () => effect({ t: "ad", v: 0x3c }), { has: [{ reg: "ad", value: 0x3c }], atLeast: 1 });
add("envelopes", "sustain-release-command", () => effect({ t: "sr", v: 0x47 }), { has: [{ reg: "sr", value: 0x47 }], atLeast: 1 });

// Wave tables
add("wavetables", "delay", () => held(table([{ w: 0x81, s: 0 }, { delay: 6 }, { w: LEAD, s: 0 }])), { sequence: [{ reg: "ctrl", values: [0x81, LEAD] }], atLeast: 1, notes: false });
add("wavetables", "long-delay", () => held(table([{ w: 0x11, s: 0 }, { delay: 15 }, { w: LEAD, s: 0 }])), { sequence: [{ reg: "ctrl", values: [0x11, LEAD] }], atLeast: 1 });
add("wavetables", "loop", () => held(table([{ w: 0x11, s: 0 }, { w: LEAD, s: 0 }], 0)), { moves: [{ reg: "ctrl", up: 8, down: 8 }], atLeast: 1, notes: false });
add("wavetables", "jump-into-middle", () => held(table([{ w: 0x81, s: 0 }, { w: 0x11, s: 0 }, { w: LEAD, s: 0 }], 1)), { moves: [{ reg: "ctrl", up: 8, down: 8 }], sequence: [{ reg: "ctrl", values: [0x81, 0x11, LEAD, 0x11, LEAD] }], notes: false });
add("wavetables", "absolute-pitches", () => riff(table([{ w: 0x81, abs: 84 }, { w: 0x41, abs: 36 }, { w: LEAD, s: 0 }])), { notes: false, sequence: [{ reg: "ctrl", values: [0x81, 0x41, LEAD] }] });
add("wavetables", "relative-pitches", () => riff(table([{ w: LEAD, s: 12 }, { w: LEAD, s: 7 }, { w: LEAD, s: 0 }])), { notes: false, moves: [{ reg: "freq", down: 6 }] });
add("wavetables", "long-program", () => held(table(Array.from({ length: 24 }, (_, i) => ({ w: i % 2 ? LEAD : 0x11, s: i % 12 })))), { notes: false, moves: [{ reg: "freq", up: 15, down: 1 }] });
add("wavetables", "drum", () => riff(table([{ w: 0x81, abs: 80 }, { w: 0x41, abs: 30 }, { w: 0x40, abs: 24 }, { w: 0x80, abs: 80 }])), { notes: false, sequence: [{ reg: "ctrl", values: [0x81, 0x41, 0x40, 0x80] }] });
add("wavetables", "shared-program", () => one([ins(), ins({ name: "second", ad: 0x33 })], [pattern(16, { 0: row(48, 0), 8: row(55, 1) })]), {});

// Pulse
add("pulse", "set", () => riff(pulsed([{ set: 0x400 }])), { has: [{ reg: "pulse", value: 0x400, mask: 0xff0 }] });
add("pulse", "set-narrow", () => riff(pulsed([{ set: 0x080 }])), { has: [{ reg: "pulse", value: 0x080, mask: 0xff0 }] });
add("pulse", "set-wide", () => riff(pulsed([{ set: 0xf80 }])), { has: [{ reg: "pulse", value: 0xf80, mask: 0xff0 }] });
add("pulse", "set-twice", () => held(pulsed([{ set: 0x200 }, { add: 0, n: 8 }, { set: 0xc00 }])), { sequence: [{ reg: "pulse", values: [0x200, 0xc00], mask: 0xff0 }] });
add("pulse", "add", () => held(pulsed([{ set: 0x200 }, { add: 0x20, n: 40 }])), { moves: [{ reg: "pulse", up: 30 }] });
add("pulse", "subtract", () => held(pulsed([{ set: 0xe00 }, { add: -0x20, n: 40 }])), { moves: [{ reg: "pulse", down: 30 }] });
add("pulse", "sweep", () => held(pulsed([{ set: 0x400 }, { add: 0x40, n: 16 }, { add: -0x40, n: 16 }], { pulseLoop: 1 })), { moves: [{ reg: "pulse", up: 20, down: 20 }] });
add("pulse", "wraparound", () => held(pulsed([{ set: 0xf00 }, { add: 0x40, n: 32 }])), { moves: [{ reg: "pulse", up: 20, down: 1 }] });
add("pulse", "jump-to-set", () => held(pulsed([{ set: 0x100 }, { add: 0x10, n: 8 }, { set: 0x900 }, { add: -0x10, n: 8 }], { pulseLoop: 0 })), { moves: [{ reg: "pulse", up: 8, down: 8 }] });

// Filters
const LP = [{ set: {} }];
add("filters", "route-voice-1", () => filtered(LP), { has: [{ reg: "route", value: 1 }, { reg: "mode", value: 1 }] });
add("filters", "route-two-voices", () => filtered(LP, 2), { has: [{ reg: "route", value: 3 }] });
add("filters", "route-three-voices", () => filtered(LP, 3), { has: [{ reg: "route", value: 7 }] });
for (const res of [0, 4, 15]) add("filters", `resonance-${res}`, () => filtered([{ set: { res } }]), { has: [{ reg: "res", value: res }, { reg: "route", value: 1 }] });
for (const [id, mode] of [["lowpass", 1], ["bandpass", 2], ["highpass", 4], ["notch", 5], ["all-passbands", 7], ["low-and-band", 3]]) add("filters", `mode-${id}`, () => filtered([{ set: { mode } }]), { has: [{ reg: "mode", value: mode }] });
for (const cutoff of [0x08, 0x80, 0xf0]) add("filters", `cutoff-${cutoff}`, () => filtered([{ set: { cutoff } }]), { has: [{ reg: "cutoff", value: cutoff }] });
add("filters", "sweep-up", () => filtered([{ set: { cutoff: 0x20 } }, { add: 4, n: 40 }]), { moves: [{ reg: "cutoff", up: 20 }] });
add("filters", "sweep-down", () => filtered([{ set: { cutoff: 0xe0 } }, { add: -4, n: 40 }]), { moves: [{ reg: "cutoff", down: 20 }] });
add("filters", "sweep-loop", () => filtered([{ set: { cutoff: 0x40 } }, { add: 4, n: 16 }, { add: -4, n: 16 }], 1, { filterLoop: 1 }), { moves: [{ reg: "cutoff", up: 16, down: 16 }] });
add("filters", "mode-change", () => filtered([{ set: { mode: 1 } }, { add: 1, n: 8 }, { set: { mode: 4 } }]), { sequence: [{ reg: "mode", values: [1, 4] }] });
add("filters", "shared-change", () => song({
  instruments: [ins({ filter: [{ set: { mode: 1, res: 8, mask: 3, cutoff: 0x20 } }, { add: 2, n: 60 }] }), ins({ name: "second", filter: [{ set: { mode: 1, res: 8, mask: 3, cutoff: 0xa0 } }] })],
  patterns: [HELD(0), pattern(16, { 0: {}, 6: row(C4 - 12, 1) })], voices: [[{ p: 0 }], [{ p: 1 }]],
}), { sequence: [{ reg: "cutoff", values: [0x20, 0xa0] }] }, ["goattracker", "cheesecutter", "sf2"]);
add("filters", "cutoff-command", () => effect({ t: "cutoff", v: 0x90 }, ins({ filter: [{ set: { mode: 1, res: 8, mask: 1, cutoff: 0x20 } }] })), { has: [{ reg: "cutoff", value: 0x90 }] });
add("filters", "unrouted-voice-beside", () => song({ instruments: [ins({ filter: [{ set: { mode: 1, res: 8, mask: 1, cutoff: 0x40 } }] }), ins({ name: "dry" })], patterns: [RIFF(), pattern(16, { 0: row(C4 - 24, 1) })], voices: [[{ p: 0 }], [{ p: 1 }]] }), { has: [{ reg: "route", value: 1 }] });

// Timing
for (const tempo of [3, 4, 8, 12]) add("timing", `tempo-${tempo}`, () => one([ins()], [rows([48, 50, 52, 53, 55, 57, 59, 60])], { tempo }), { gaps: [{ calls: [tempo, tempo, tempo, tempo] }] });
const scale = () => [rows([48, 50, 52, 53, 55, 57, 59, 60])];
for (const [a, b] of [[8, 4], [6, 3], [9, 6]]) add("timing", `funk-${a}-${b}`, () => one([ins()], scale(), { tempo: [a, b] }), { gaps: [{ calls: [a, b, a, b] }] });
add("timing", "tempo-change", () => one([ins()], [pattern(16, { 0: row(48, 0), 1: row(50, 0), 2: row(52, 0, { fx: { t: "tempo", v: 9 } }), 3: row(53, 0), 4: row(55, 0), 5: row(57, 0) })]), { gaps: [{ calls: [6, 6, 9, 9] }] });
add("timing", "alternating-commands", () => one([ins()], [pattern(8, Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, row(48 + i, 0, { fx: { t: "tempo", v: i % 2 ? 4 : 8 } })])))]), { gaps: [{ calls: [8, 4, 8, 4] }] });
add("timing", "per-voice-tempo", () => song({ patterns: [pattern(8, { 0: row(48, 0), 2: row(52, 0), 4: row(55, 0), 6: row(60, 0) }), pattern(8, { 0: row(36, 0, { fx: { t: "trackTempo", v: 9 } }), 4: row(43, 0) })], voices: [[{ p: 0 }], [{ p: 1 }]] }), { atLeast: 2 });
for (const multiplier of [2, 4]) add("timing", `multispeed-${multiplier}`, () => riff(ins(), { multiplier }), { gaps: [{ calls: [24 * multiplier, 24 * multiplier, 24 * multiplier] }] });
add("timing", "multispeed-table", () => riff(table([{ w: LEAD, s: 0 }, { w: LEAD, s: 12 }], 0), { multiplier: 2 }), { notes: false, moves: [{ reg: "freq", up: 20, down: 20 }] });
add("timing", "offset-voices", () => song({ patterns: [RIFF(), pattern(16, { 2: row(36, 0), 7: row(43, 0), 9: row(41, 0), 13: row(31, 0) })], voices: [[{ p: 0 }], [{ p: 1 }]] }));

// Structure
const two = () => [RIFF(), pattern(16, { 0: row(50, 0), 4: row(53, 0), 8: row(57, 0), 12: row(62, 0) })];
add("structure", "repeats", () => one([ins()], two(), { voices: [[{ p: 0 }, { p: 0 }, { p: 0 }, { p: 1 }]] }), { calls: 450, atLeast: 13 });
add("structure", "transpose-up", () => one([ins()], two(), { voices: [[{ p: 0 }, { p: 0, t: 5 }]] }), { calls: 250, atLeast: 8 });
add("structure", "transpose-down", () => one([ins()], two(), { voices: [[{ p: 0 }, { p: 0, t: -7 }]] }), { calls: 250, atLeast: 8 });
add("structure", "transpose-mixed", () => one([ins()], two(), { voices: [[{ p: 0, t: 12 }, { p: 1, t: -12 }, { p: 0 }]] }), { calls: 350, atLeast: 12 });
add("structure", "independent-loops", () => song({ patterns: [...two(), BASS()], voices: [[{ p: 0 }, { p: 1 }, { p: 0 }], [{ p: 2 }, { p: 2, t: 5 }]] }), { calls: 450, atLeast: 6 });
add("structure", "loop-into-middle", () => one([ins()], two(), { voices: [[{ p: 0 }, { p: 1 }]], loops: [1, 0, 0] }), { calls: 350, atLeast: 8 });
add("structure", "reuse-across-voices", () => song({ patterns: [RIFF()], voices: [[{ p: 0 }], [{ p: 0, t: -12 }], [{ p: 0, t: 7 }]] }));
add("structure", "three-patterns", () => one([ins()], [...two(), BASS()], { voices: [[{ p: 0 }, { p: 1 }, { p: 2 }]] }), { calls: 350, atLeast: 9 });
const tunes = (n) => Array.from({ length: n }, (_, i) => ({ voices: [[{ p: 1, t: i }], [{ p: 2 }], [{ p: 2 }]], loops: [0, 0, 0] }));
for (const n of [1, 3]) add("structure", `subtunes-${n + 1}`, () => song({ patterns: two(), voices: [[{ p: 0 }]], subtunes: tunes(n) }));
add("structure", "silent-voices", () => song({ patterns: [RIFF()], voices: [[], [], [{ p: 0 }]] }));

// Samples: the volume register and the TEST bit as sample outputs.
add("samples", "volume-steps", () => one([ins()], [pattern(16, Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, { ...(i ? {} : row(48, 0)), fx: { t: "volume", v: i % 2 ? 3 : 12 } }])))], { tempo: 3 }), { atLeast: 1, moves: [{ reg: "volume", up: 6, down: 6 }] });
add("samples", "volume-ramp", () => one([ins()], [pattern(16, Object.fromEntries(Array.from({ length: 16 }, (_, i) => [i, { ...(i ? {} : row(48, 0)), fx: { t: "volume", v: 15 - i } }])))]), { atLeast: 1, moves: [{ reg: "volume", down: 12 }] });
add("samples", "test-bit-pulse", () => held(pulsed([{ set: 0x800 }], { wave: [{ w: 0x49, s: 0 }, { w: 0x41, s: 0 }], waveLoop: 0 })), { moves: [{ reg: "ctrl", up: 16, down: 16 }], notes: false });
add("samples", "test-bit-noise", () => held(table([{ w: 0x89, s: 0 }, { w: 0x81, s: 0 }], 0)), { moves: [{ reg: "ctrl", up: 16, down: 16 }], notes: false });

// Multi-SID
const stereo = (patterns, voices, instruments = [ins()]) => song({ sids: 2, instruments, patterns, voices });
add("multi-sid", "notes", () => stereo(two(), [[{ p: 0 }], [], [], [{ p: 1 }]]));
add("multi-sid", "six-voices", () => stereo(two(), [[{ p: 0 }], [{ p: 1 }], [{ p: 0, t: -12 }], [{ p: 1, t: -12 }], [{ p: 0, t: 7 }], [{ p: 1, t: 7 }]]));
add("multi-sid", "second-sid-only", () => stereo(two(), [[], [], [], [{ p: 0 }]]));
add("multi-sid", "cross-chip-timing", () => stereo([RIFF(), pattern(16, { 1: row(36, 0), 5: row(40, 0), 9: row(43, 0), 13: row(48, 0) })], [[{ p: 0 }], [], [], [{ p: 1 }]]));
add("multi-sid", "transposed", () => stereo([RIFF()], [[{ p: 0 }, { p: 0, t: 5 }], [], [], [{ p: 0, t: -5 }, { p: 0 }]]), { calls: 250, atLeast: 8 });
add("multi-sid", "independent-filters", () => stereo(two(), [[{ p: 0 }], [], [], [{ p: 1 }]], [
  ins({ filter: [{ set: { mode: 1, res: 8, mask: 1, cutoff: 0x30 } }] }),
  ins({ name: "second", filter: [{ set: { mode: 4, res: 2, mask: 1, cutoff: 0xc0 } }] })].map((i) => i)), {});

// Metadata
const meta = (extra) => riff(ins(), extra);
const WITH_TEXT = ["goattracker", "sidwizard", "cheesecutter"];
add("metadata", "title-and-author", () => meta({ title: "A Title", author: "An Author" }), {}, WITH_TEXT);
add("metadata", "long-title", () => meta({ title: "A title of thirty-one characters", author: "ab" }), {}, ["cheesecutter"]);
add("metadata", "punctuation", () => meta({ title: "Take #2 (v1.0)!", author: "A & B / C" }), {}, WITH_TEXT);
add("metadata", "empty-texts", () => meta({ title: "", author: "" }), {}, WITH_TEXT);
add("metadata", "copyright", () => meta({ copyright: "2026 Tester" }), {}, ["goattracker"]);
add("metadata", "instrument-names", () => one([ins({ name: "Bass 01" }), ins({ name: "Lead !?" })], [pattern(16, { 0: row(36, 0), 8: row(60, 1) })]), {}, WITH_TEXT);
add("metadata", "unused-instrument", () => one([ins(), ins({ name: "spare", ad: 0x33 })], [RIFF()]));
add("metadata", "unused-pattern", () => one([ins()], two()));
add("metadata", "unused-tables", () => one([ins(), ins({ name: "spare", ad: 0x33, wave: [{ w: 0x81, s: 0 }, { w: 0x11, s: 5 }], pulse: [{ set: 0x100 }, { add: 0x10, n: 5 }] })], [RIFF()]));

// Boundaries
const many = (n) => one(Array.from({ length: n }, (_, i) => ins({ name: `i${i}`, sr: 0xa0 + (i % 16) })), [pattern(n, Object.fromEntries(Array.from({ length: n }, (_, i) => [i, row(36 + (i % 40), i)])))], { tempo: 3 });
for (const n of [16, 31, 32, 48, 62]) add("boundaries", `instruments-${n}`, () => many(n), { atLeast: n, calls: 3 * n + 40, has: [{ reg: "sr", value: 0xa0 + ((n - 1) % 16) }] });
for (const length of [1, 64, 96, 128]) add("boundaries", `pattern-rows-${length}`, () => one([ins()], [pattern(length, { 0: row(48, 0), [Math.floor(length / 2)]: row(52, 0), [length - 1]: row(55, 0) })], { tempo: 3 }), { calls: 6 * length + 60, atLeast: Math.min(3, length) });
for (const n of [32, 100]) add("boundaries", `patterns-${n}`, () => one([ins()], Array.from({ length: n }, (_, i) => pattern(4, { 0: row(24 + (i % 60), 0) })), { voices: [Array.from({ length: n }, (_, p) => ({ p }))], tempo: 3 }), { calls: 12 * n + 40, atLeast: n });
add("boundaries", "order-list-100", () => one([ins()], [pattern(4, { 0: row(48, 0) })], { voices: [Array.from({ length: 100 }, (_, i) => ({ p: 0, t: i % 2 }))], tempo: 3 }), { calls: 1300, atLeast: 100 });
add("boundaries", "wave-program-60", () => held(table(Array.from({ length: 60 }, (_, i) => ({ w: i % 2 ? LEAD : 0x11, s: i % 24 })))), { notes: false, moves: [{ reg: "freq", up: 50 }] });
add("boundaries", "dense-three-voices", () => song({ patterns: [rows([48, 52, 55, 60, 64, 67, 72, 76]), rows([36, 36, 43, 43, 41, 41, 43, 43])], voices: [[{ p: 0 }], [{ p: 1 }], [{ p: 0, t: 7 }]], tempo: 3 }), { atLeast: 8 });
for (const n of [8, 32]) add("boundaries", `subtunes-${n}`, () => song({ patterns: two(), voices: [[{ p: 0 }]], subtunes: tunes(n - 1) }));

export const CASES = list;
