// A tracker project as a Meaning: what its player does in each call, said in the terms of "When things happen".
// The songs are made up here. The expected calls follow from the documented order of GoatTracker 2's player: the attack
// writes the first waveform, its tables start one call later, and a row is read `gateLead` calls before it begins.
import { describe, it } from "node:test";
import assert from "#test/assert";
import { lift } from "../../src/interchange/text/lift.ts";
import { GOATTRACKER_RULES } from "../../src/interchange/text/rules.ts";
import { writeText } from "../../src/interchange/text/write.ts";
import { registers } from "./kit.mjs";

const NO_RESTS = { ...GOATTRACKER_RULES, rests: { pulse: "none", pitch: "none" } };
const on = (pitch, instrument, ...commands) => ({ note: { kind: "on", pitch, restart: true }, instrument, commands });
const glide = (pitch, ...commands) => ({ note: { kind: "on", pitch, restart: false }, commands });
const held = (...commands) => ({ note: { kind: "rest" }, commands });
const off = (...commands) => ({ note: { kind: "off" }, commands });
const wave = (control, pitch = { rel: 0 }, wait = 0) => ({ kind: "wave", wait, control, pitch });
const instrument = (id, fields = {}) => ({
  id, name: { text: `voice ${id}` }, envelope: [0, 9, 8, 4], start: { control: 0x09, gate: null }, gateLead: 2,
  restart: { gateOff: true, envelope: "player", control: null }, vibrato: { shape: null, delay: null }, tables: { wave: { table: 0, position: 0 } }, ...fields,
});
const KINDS = ["wave", "pulse", "filter", "speed"];
function project({ rows, instruments = [instrument(1)], tables = {}, tempo = [6], callsPerFrame = 1 }) {
  const entries = { wave: [wave(0x41), { kind: "end" }], pulse: [], filter: [], speed: [], ...tables };
  return {
    source: { format: "goattracker", version: "GTS5" }, texts: { title: { text: "Small song" }, author: { text: "" }, copyright: { text: "" } },
    clock: "PAL", sids: 1, callsPerFrame, rules: { commandCall: 1, instrumentWithoutNote: "vibrato" },
    subtunes: [{ tempo: { cycle: tempo }, channels: rows.map((_, n) => ({ order: [{ pattern: n, repeat: 1, transpose: 0 }], loop: { entry: 0 } })) }],
    patterns: rows.map((list, id) => ({ id, rows: list })), instruments,
    tables: KINDS.map((kind, id) => ({ id, kind, entries: entries[kind] })), extras: [],
  };
}
/** The song in SIDSource's player: [frequency, width, control, attack/decay, sustain/release] of a voice from its first attack on. */
function played(song, rules = NO_RESTS, voice = 1) {
  const written = writeText(lift(project(song), rules));
  const all = registers(written.text).map((hex) => Buffer.from(hex, "hex")), at = 7 * (voice - 1);
  const start = all.findIndex((r) => [0, 7, 14].some((v) => r[v + 4] & 1));
  const calls = all.slice(start).map((r) => ({ freq: r.readUInt16LE(at), width: r.readUInt16LE(at + 2) & 4095, control: r[at + 4], adsr: r[at + 5] << 8 | r[at + 6], cutoff: r[21] & 7 | r[22] << 3, resonance: r[23] >> 4, route: r[23] & 15, mode: r[24] >> 4, volume: r[24] & 15 }));
  return { text: written.text, losses: written.losses, calls, column: (name, from, to) => calls.slice(from, to).map((c) => c[name]) };
}
const codes = (losses) => [...new Set(losses.map((l) => l.code))];
const hex = (list) => list.map((n) => n.toString(16)).join(" ");

describe("lift: notes and wave tables", () => {
  it("plays the first waveform for one call and the table from the next one", () => {
    // Call 0: test bit and gate. Then noise on G-5 for one call, then the pulse at the played C-4 (4455).
    const song = played({ rows: [[on(48, 1), held(), held()]], tables: { wave: [wave(0x81, { abs: 67 }), wave(0x41), { kind: "end" }] } });
    assert.equal(hex(song.column("control", 0, 5)), "9 81 41 41 41");
    assert.deepEqual(song.column("freq", 1, 4), [13350, 4455, 4455]);
  });
  it("closes the gate of a released note as many calls before its row as the instrument says", () => {
    const song = played({ rows: [[on(48, 1), held(), off(), held()]], instruments: [instrument(1, { gateLead: 3 })] });
    // The release row begins in call 12.
    assert.equal(hex(song.column("control", 7, 13)), "41 41 40 40 40 40");
  });
  it("starts a hard restart when the instrument that sounds says so and with the envelope of the player", () => {
    const song = played({ rows: [[on(48, 1), on(50, 2), on(48, 1)]], instruments: [instrument(1, { gateLead: 1 }), instrument(2, { gateLead: 3, envelope: [1, 2, 3, 4] })] });
    assert.equal(hex(song.column("adsr", 4, 7)), "984 f00 1234");
    assert.equal(hex(song.column("adsr", 8, 13)), "1234 f00 f00 f00 984");
    assert.equal(hex(song.column("control", 8, 13)), "41 40 40 40 9");
  });
  it("keeps the envelope of a note whose instrument does not restart it", () => {
    const soft = instrument(2, { restart: null, envelope: [0, 9, 8, 4], tables: { wave: { table: 0, position: 1 } } });
    const song = played({ rows: [[on(48, 1), on(55, 2), held()]], instruments: [instrument(1), soft], tables: { wave: [wave(0x41), { kind: "end" }, wave(0x21), { kind: "end" }] } });
    assert.equal(song.column("control", 0, 12).every((c) => c & 1), true, song.text);
  });
  it("leaves the tables running after a release when they still move", () => {
    const loop = [wave(0x41), wave(0x41, { rel: 12 }), { kind: "jump", jump: 0 }];
    const song = played({ rows: [[on(48, 1), off(), held(), held()]], tables: { wave: loop } });
    assert.deepEqual(song.column("freq", 6, 10).sort(), [4455, 4455, 8910, 8910]);
    assert.equal(song.column("control", 4, 20).every((c) => c === 0x40), true);
  });
  it("keeps a wavetable pitch within the range for every note that follows without an attack", () => {
    // E-7 (88) takes an octave up to E-8, which the pitch table of the player does not hold.
    const song = played({ rows: [[on(48, 1), glide(88, { kind: "portamento", rate: "immediate", lasts: "row" }), held()]], tables: { wave: [wave(0x41, { rel: 12 }), { kind: "jump", jump: 0 }] } });
    assert.deepEqual(codes(song.losses), ["wavetable pitch above the highest note"]);
  });
  it("carries the transposition of the end into the loop", () => {
    // The second entry transposes by 5 and the order list starts again without a transposition.
    const song = project({ rows: [[on(48, 1)]] });
    song.subtunes[0].channels[0].order = [{ pattern: 0, repeat: 1 }, { pattern: 0, repeat: 1, transpose: 5 }];
    const calls = registers(writeText(lift(song, NO_RESTS)).text).map((r) => Buffer.from(r, "hex")), start = calls.findIndex((r) => r[4] & 1);
    assert.deepEqual([1, 7, 13, 19].map((n) => calls[start + n].readUInt16LE(0)), [4455, 5947, 5947, 5947]);
  });
  it("names a second waveform beside noise", () => {
    const song = played({ rows: [[on(48, 1), held({ kind: "waveform", value: 0x85 & 0xf1 | 0x10 }), held()]] });
    assert.deepEqual(codes(song.losses), ["noise with a second waveform"]);
  });
});

describe("lift: tempo", () => {
  const calls = (song) => song.calls.map((c, n) => [c.control, n]).filter(([c], n, list) => c === 9 && list[n - 1]?.[0] !== 9).map(([, n]) => n);
  it("says two row lengths that alternate as a frame grid", () => {
    const row = on(48, 1);
    const song = played({ rows: [[{ ...row, commands: [{ kind: "tempo", scope: "all", cycle: [7, 5] }] }, row, row, row]] });
    assert.match(song.text, /frames: \[7, 5\]/);
    assert.deepEqual(calls(song).slice(0, 5), [0, 7, 12, 19, 24]);
  });
  it("gives rows of another length lengths of their own", () => {
    const row = on(48, 1), slow = on(48, 1, { kind: "tempo", scope: "all", cycle: [9] });
    const song = played({ rows: [[row, row, row, row, slow]] });
    // The rows before the command last 6 calls in the first round.
    assert.match(song.text, /frames: \[6\]/);
    assert.deepEqual(calls(song).slice(0, 5), [0, 6, 12, 18, 24]);
  });
});

describe("lift: pulse", () => {
  const sweep = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 32, calls: 40 }, { kind: "end" }] };
  const swept = instrument(1, { tables: { wave: { table: 0, position: 0 }, pulse: { table: 1, position: 0 } } });
  const rows = [[on(48, 1), ...Array.from({ length: 11 }, () => held())]];
  it("starts the table one call after the gate", () => {
    const song = played({ rows, instruments: [swept], tables: sweep });
    assert.deepEqual(song.column("width", 1, 5), [1024, 1056, 1088, 1120]);
    assert.deepEqual(codes(song.losses), []);
  });
  it("gives a sweep that rests in each row its mean speed, so that it ends in the same call", () => {
    const song = played({ rows, instruments: [swept], tables: sweep }, GOATTRACKER_RULES);
    // The rows are read in calls 4, 10, 16 ... and the sweep stands there: 40 steps from call 2 on end in call 49.
    assert.equal(song.calls[49].width, 1024 + 40 * 32);
    assert.equal(song.calls[48].width < 1024 + 40 * 32, true);
    assert.equal(song.calls.slice(2, 49).every(({ width }, n) => { const moved = Array.from({ length: n + 1 }, (_, k) => k + 2).filter((c) => c % 6 !== 4).length; return Math.abs(width - 1024 - 32 * moved) <= 32; }), true);
    assert.deepEqual(codes(song.losses), ["pulse sweep without the rest of each row"]);
  });
  it("names a table that still moves when the next hard restart begins", () => {
    // The sweep lasts 41 calls and the restart of the second note begins in call 10; a short sweep has ended by then.
    const again = [[on(48, 1), held(), on(48, 1), ...Array.from({ length: 9 }, () => held())]];
    assert.deepEqual(codes(played({ rows: again, instruments: [swept], tables: sweep }).losses), ["pulse table that stands in the hard restart"]);
    const short = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 32, calls: 4 }, { kind: "end" }] };
    assert.deepEqual(codes(played({ rows: again, instruments: [swept], tables: short }).losses), []);
  });
  it("writes the rests of a short sweep", () => {
    const short = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 32, calls: 4 }, { kind: "end" }] };
    const song = played({ rows, instruments: [swept], tables: short }, GOATTRACKER_RULES);
    assert.deepEqual(song.column("width", 1, 8), [1024, 1056, 1088, 1088, 1120, 1152, 1152]);
    assert.deepEqual(codes(song.losses), []);
  });
  it("wraps a loop that leaves the range", () => {
    const loop = { pulse: [{ kind: "pulse", set: 3960, calls: 1 }, { kind: "pulse", add: 64, calls: 2 }, { kind: "jump", jump: 1 }] };
    const song = played({ rows, instruments: [swept], tables: loop });
    // The first round of two calls stays in it, the second does not.
    assert.deepEqual(song.column("width", 1, 6), [3960, 4024, 4088, 56, 120]);
  });
});

describe("lift: filter", () => {
  const table = { filter: [{ kind: "filter", mode: 0x10, resonance: 15, route: 1, calls: 1 }, { kind: "filter", set: 800 }, { kind: "filter", add: 16, calls: 20 }, { kind: "end" }] };
  const filtered = instrument(1, { tables: { wave: { table: 0, position: 0 }, filter: { table: 2, position: 0 } } });
  it("keeps the calls of the steps behind the first one", () => {
    const song = played({ rows: [[on(48, 1), held(), held()]], instruments: [filtered], tables: table });
    // Cutoff 800 / 16 in $D416 is 400 in eleven bits; each step adds 8.
    assert.deepEqual(song.column("cutoff", 1, 5), [400, 408, 416, 424]);
    assert.deepEqual([song.calls[1].resonance, song.calls[1].route, song.calls[1].mode], [15, 1, 1]);
  });
  it("lets a command on a note change the chip one call after the gate", () => {
    const song = played({ rows: [[on(48, 1, { kind: "volume", value: 7 }), held()]] });
    assert.deepEqual(song.column("volume", 0, 3), [15, 7, 7]);
  });
  it("names all values of the filter when a voice changes it that does not drive it", () => {
    const fixed = { filter: [...table.filter.slice(0, 2), { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), held(), held()], [on(60, 2), held({ kind: "filter", cutoff: 1600 }), held()]], instruments: [filtered, instrument(2)], tables: fixed });
    const { cutoff, resonance, route, mode } = song.calls[8];
    assert.deepEqual({ cutoff, resonance, route, mode }, { cutoff: 800, resonance: 15, route: 1, mode: 1 });
  });
  it("names a filter that no voice uses", () => {
    const song = played({ rows: [[on(48, 1), held({ kind: "filter", resonance: 0, route: 0 })]], instruments: [filtered], tables: table });
    assert.deepEqual(codes(song.losses), ["filter without a voice"]);
  });
});

describe("lift: movement of the pitch", () => {
  const units = (value) => ({ unit: "register", value });
  const slide = (value) => ({ kind: "slide", direction: "up", rate: units(value), lasts: "row" });
  const to = (rate) => ({ kind: "portamento", rate, lasts: "row" });
  it("moves a slide for its row and keeps the pitch afterwards", () => {
    const song = played({ rows: [[on(48, 1), held(slide(60)), held(), held()]] }, GOATTRACKER_RULES);
    // Five of the six calls of a row move: 300 in all.
    assert.equal(song.calls[14].freq, 4455 + 300);
    assert.deepEqual(codes(song.losses), ["slide without the rest of each row"]);
  });
  it("lets a glide arrive in the call that the rests give", () => {
    // C-4 to D-4 are 546 units: 100 in each call need six moves. The row of six calls holds five of them, so it ends in the next row.
    const song = played({ rows: [[on(48, 1), glide(50, to(units(100))), held(to(units(100))), held()]] }, GOATTRACKER_RULES);
    assert.deepEqual(song.column("freq", 12, 14).map((f) => f === 5001), [false, true]);
  });
  it("changes the pitch at once without rests and one call later with them", () => {
    const rows = [[on(48, 1), glide(50, to("immediate")), held()]];
    assert.deepEqual(played({ rows }).column("freq", 5, 8), [4455, 5001, 5001]);
    assert.deepEqual(played({ rows }, GOATTRACKER_RULES).column("freq", 5, 8), [4455, 4455, 5001]);
  });
  it("takes a pitch that the wave table has left to the note of a glide", () => {
    const fixed = { wave: [wave(0x41, { abs: 36 }), { kind: "end" }] };
    assert.equal(played({ rows: [[on(48, 1), glide(50, to("immediate")), held()]], tables: fixed }).calls[7].freq, 5001);
  });
  it("starts the vibrato after the wave table and its delay", () => {
    const shape = { depth: units(20), callsPerDirection: 4, firstCalls: 2 };
    const song = played({ rows: [[on(48, 1), held(), held(), held()]], instruments: [instrument(1, { vibrato: { shape, delay: 3 } })] });
    // One step of the table and three calls of delay: the first move comes in call 5.
    assert.deepEqual(song.column("freq", 4, 12), [4455, 4475, 4495, 4475, 4455, 4435, 4415, 4435]);
  });
  it("names what the language cannot say about a slide and a vibrato", () => {
    const shape = { depth: units(20), callsPerDirection: 3, firstCalls: 1 };
    const song = played({ rows: [[on(48, 1), held(slide(60)), glide(50, to("immediate")), held({ kind: "vibrato", shape, lasts: "row" }), held()]] });
    assert.deepEqual(codes(song.losses).sort(), ["glide or legato note after a slide", "slide that starts one call late", "vibrato that starts one call late", "vibrato whose period is no multiple of four calls"]);
  });
});
