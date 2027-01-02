// A converted song plays each value in the same call of a note as the original: the CheeseCutter import, and what the
// GoatTracker, SID-Wizard and CheeseCutter exports make of the calls in which their players differ.
import assert from "node:assert/strict";
import { test } from "node:test";
import { importCheeseCutter } from "../src/interchange/cheesecutterImport.ts";
import { classifyLossText } from "../src/interchange/loss.ts";
import { exportSwm } from "../src/interchange/swmExport.ts";
import { withReleases } from "../src/interchange/trackerVoices.ts";
import { parseSidSource } from "../src/sidsource.ts";
import { captureExecution } from "../src/verify/native/execution.ts";
import { convert } from "../src/interchange/convert.ts";
import { play } from "./corpus/check.mjs";
import { ctPlayer } from "./corpus/encoders/ct.mjs";
import { FORMATS } from "./corpus/formats.mjs";
import { instrument, pattern, row, song } from "./corpus/spec.mjs";
import { ctFile, ctInflated, orderList, rowsToSequence } from "./helpers/ctFixtures.mjs";

const noCheeseCutter = FORMATS.cheesecutter.plays() ? false : "the CheeseCutter player is not available";
const noGoatTracker = FORMATS.goattracker.plays() ? false : "gt2reloc is not available";

/** The registers after each call of a score in the player of SIDSource. */
async function playText(text, calls) {
  const sid = Buffer.from((await convert(Buffer.from(text), { from: "sidsource", to: "sid", inputName: "a.yaml" })).output);
  const data = sid.subarray(sid.readUInt16BE(6));
  const address = sid.readUInt16BE(8) || data.readUInt16LE(0);
  const run = captureExecution({
    bankRegister: 0x35, memory: [{ address, data: sid.readUInt16BE(8) ? data : data.subarray(2) }], initAddress: sid.readUInt16BE(10), playAddress: sid.readUInt16BE(12),
    a: 0, x: 0, y: 0, clock: "PAL", cyclesPerCall: 19656, sidAddresses: [0xd400],
  }, { maxCalls: calls });
  const state = new Uint8Array(25), states = [];
  for (let call = 0; call <= Math.min(calls, run.calls); call++) {
    for (let i = run.first[call]; i < run.first[call + 1]; i++) state[run.register[i]] = run.value[i];
    states.push(state.slice());
  }
  return states;
}
const gateOn = (states, after = 0) => states.findIndex((s, i) => i > after && s[4] & 1 && !(states[i - 1][4] & 1));
const pulse = (s) => s[2] | ((s[3] & 15) << 8);
const control = (s) => s[4];
/** `read` in `count` calls from the first call that opens the gate. */
const fromGate = (states, count, read, skip = 0) => { const at = gateOn(states); return states.slice(at + skip, at + count).map(read); };

/** One long note, then a release, on the first voice. */
const held = (ins, rows = {}) => song({ instruments: [instrument(ins)], patterns: [pattern(32, { 0: row(48, 0), 16: row("off"), ...rows })], voices: [[{ p: 0 }]] });
const SWEEP = { wave: [{ w: 0x41, s: 0 }], pulse: [{ set: 0x400 }, { add: 0x20, n: 40 }] };

async function original(spec) {
  const bytes = Buffer.from(FORMATS.cheesecutter.encode(spec));
  return { bytes, states: (await play("cheesecutter", bytes, 200)).states, text: importCheeseCutter(bytes).yaml };
}

test("a CheeseCutter note starts its wave and pulse programs in the call after the one that opens the gate", { skip: noCheeseCutter }, async () => {
  const { states, text } = await original(held(SWEEP));
  const score = await playText(text, 200);
  assert.deepEqual(fromGate(score, 60, control), fromGate(states, 60, control));
  // The width of the first call is not heard: no waveform is on.
  assert.deepEqual(fromGate(score, 60, pulse, 1), fromGate(states, 60, pulse, 1));
});

test("the tables of a CheeseCutter note go on after its gate closes", { skip: noCheeseCutter }, async () => {
  const { states, text } = await original(held({ ...SWEEP, pulse: [{ set: 0x200 }, { add: 0x08, n: 127 }] }));
  const score = await playText(text, 200);
  assert.deepEqual(fromGate(score, 125, pulse, 1), fromGate(states, 125, pulse, 1));
  assert.ok(new Set(fromGate(score, 125, pulse, 100)).size > 20);
});

test("a CheeseCutter filter program routes the voices it names, and the call that reads a step does not sweep", { skip: noCheeseCutter }, async () => {
  const { states, text } = await original(held({ filter: [{ set: { mode: 1, res: 8, mask: 3, cutoff: 0x20 } }, { add: 2, n: 40 }] }));
  const score = await playText(text, 200);
  for (const register of [22, 23, 24]) assert.deepEqual(fromGate(score, 60, (s) => s[register]), fromGate(states, 60, (s) => s[register]), `register ${register}`);
});

const file = (extra, rows) => Buffer.from(ctFile(ctInflated({
  sequences: { 1: rowsToSequence(rows), 2: rowsToSequence(Array.from({ length: rows.length }, () => ({ note: 0 }))) },
  orders: [orderList([[0, 1]]), orderList([[0, 2]]), orderList([[0, 2]])],
  instruments: { 1: [0x09, 0xa8, 0x81, 0x08, 0, 0, 0, 1] }, wave: [[0, 0x11], [0, 0x41], [0x7e, 0]], ...extra,
})));
const NOTE = [{ note: 40, inst: 1 }, { note: 0 }, { note: 0 }, { note: 0 }];

test("the last row of a slow CheeseCutter wave program stays and does not alternate with the row before it", () => {
  const { instruments } = parseSidSource(importCheeseCutter(file({}, NOTE)).yaml);
  const [own] = Object.values(instruments);
  assert.equal(own.loop, undefined);
  assert.equal(own.wavetable.at(-1).wave, "pulse");
});

test("an envelope command on a CheeseCutter note plays from the attack, and the next note has its own envelope", () => {
  const doc = importCheeseCutter(file({ cmds: { 3: [4, 0x5a, 0x6b] } }, [{ note: 40, inst: 1, cmd: 3 }, { note: 0 }, { note: 42, inst: 1 }, { note: 0 }]));
  const envelopes = Object.values(parseSidSource(doc.yaml).instruments).map((i) => i.adsr.join());
  assert.ok(envelopes.includes("5,10,6,11") && envelopes.includes("0,9,10,8"), envelopes.join(" "));
  assert.ok(!doc.report.losses.some((l) => /next row/.test(l)));
});

test("a GoatTracker export keeps every width of a sweep although the player skips the pulse table once in each row", { skip: noCheeseCutter || noGoatTracker }, async () => {
  const { bytes } = await original(held(SWEEP));
  const text = importCheeseCutter(bytes).yaml;
  const out = await convert(Buffer.from(text), { from: "sidsource", to: "goattracker", inputName: "a.yaml" });
  const states = (await play("goattracker", Buffer.from(out.output), 200)).states, score = await playText(text, 200);
  assert.deepEqual(fromGate(states, 60, control), fromGate(score, 60, control));
  // One call of each row keeps the width of the call before it: gate timer 2 and rows of 6 calls.
  const a = fromGate(states, 40, pulse), b = fromGate(score, 40, pulse);
  const late = a.flatMap((w, call) => (call && Math.abs(w - b[call]) > 16 ? [call] : []));
  assert.deepEqual(late, [4, 10, 16, 22, 28, 34]);
});

test("the differences in time that a CheeseCutter import leaves are named with their number", () => {
  const pulse = [[0x10, 0x20, 0x80, 0x7f]], filter = [[0x90, 0xf1, 0x20, 0x7f]];
  const voice = rowsToSequence([{ note: 40, inst: 1 }, { note: 42, tied: true }, { note: 1 }, { note: 0 }]);
  const bytes = Buffer.from(ctFile(ctInflated({
    sequences: { 1: voice, 2: voice, 3: rowsToSequence([{ note: 0 }, { note: 0 }, { note: 0 }, { note: 0 }]) },
    orders: [orderList([[0, 1]]), orderList([[0, 2]]), orderList([[0, 3]])],
    instruments: { 1: [0x09, 0xa8, 0x80, 0x08, 1, 1, 0, 1] }, wave: [[0, 0x41], [0x7e, 0]], pulse, filter,
  })));
  const losses = importCheeseCutter(bytes).report.losses;
  assert.ok(losses.some((l) => /^4 gate off/.test(l)), "two tied notes and two gate offs");
  assert.ok(losses.some((l) => /stop at the hard restart/.test(l)));
  const code = (pattern) => classifyLossText(losses.find((l) => pattern.test(l))).code;
  assert.deepEqual([code(/^4 gate off/), code(/stop at the hard restart/), code(/several voices start a filter/)], ["timing.approximated", "timing.approximated", "filter.approximated"]);
  assert.ok(losses.some((l) => /^1 time\(s\) several voices start a filter program/.test(l)));
});

const SCORE = (instruments, groove, bars = 1) => `sidsource: "1.7"\ntitle: T\ntempo: 125\ninstruments:\n${instruments}\nvoices:\n  - { id: 1, instrument: i0, patterns: { A: { groove: [${groove}] } } }\ntimeline:\n  - { section: a, bars: ${bars}, layers: { v1: A } }\n`;

test("a CheeseCutter export writes the envelope, volume and gate changes of a held note", { skip: noCheeseCutter }, async () => {
  const text = SCORE("  i0: { waveform: saw, adsr: [0, 9, 10, 8] }",
    '{ note: C4, len: 1 }, { note: "~", set: { adsr: [1, 2, 3, 4] } }, { note: "~", set: { gate: false } }, { note: "~", set: { gate: true, volume: 7 } }');
  const out = await convert(Buffer.from(text), { from: "sidsource", to: "cheesecutter", inputName: "a.yaml", driver: ctPlayer() });
  const states = (await play("cheesecutter", Buffer.from(out.output), 120)).states;
  assert.ok(states.some((s) => s[5] === 0x12 && s[6] === 0x34));
  assert.ok(states.some((s) => s[4] === 0x20 && s[5] === 0x12));
  assert.ok(states.some((s) => s[4] === 0x21 && (s[24] & 15) === 7));
  assert.ok(!out.losses.some((l) => l.code === "set.dropped"));
});

test("a gate that a set closes for good is the release of the note", () => {
  const note = (sets) => ({ id: 1, pitch: 60, instrument: 1, on: { tick: 0, time: 0 }, off: { tick: 96, time: 2 }, durationTicks: 96, effects: { sets } });
  const [closed, reopened] = withReleases({ notes: [note([{ seconds: 1, fields: { gate: false, volume: 3 } }]), note([{ seconds: 1, fields: { gate: false } }, { seconds: 1.5, fields: { gate: true } }])] }).notes;
  assert.deepEqual(closed.release, { tick: 48, time: 1 });
  assert.deepEqual(closed.effects.sets, [{ seconds: 1, fields: { volume: 3 } }]);
  assert.equal(reopened.release, undefined);
});

test("SID-Wizard and CheeseCutter exports with too many instruments join those that differ in the envelope alone and name them", { skip: noCheeseCutter }, async () => {
  const ids = Array.from({ length: 50 }, (_, k) => k);
  const text = SCORE(ids.map((k) => `  i${k}: { waveform: saw, adsr: [${k >> 4}, ${k & 15}, 10, 8] }`).join("\n"), ids.map((k) => `{ note: C4, len: 0.5, inst: i${k} }`).join(", "), 7);
  const { losses } = exportSwm(parseSidSource(text)).report;
  const other = await convert(Buffer.from(text), { from: "sidsource", to: "cheesecutter", inputName: "a.yaml", driver: ctPlayer() });
  for (const list of [losses, other.losses]) assert.ok(list.some((l) => /differ from another one in the envelope alone/.test(l.message ?? l)), JSON.stringify(list).slice(0, 300));
});
