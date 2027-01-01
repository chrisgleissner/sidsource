// A tracker project as a Meaning: what its player does in each call, said in the terms of "When things happen".
// The songs are made up here. The expected calls follow from the documented order of GoatTracker 2's player: the attack
// writes the first waveform, its tables start one call later, and a row is read `gateLead` calls before it begins.
import { describe, it } from "node:test";
import assert from "#test/assert";
import { lift } from "../../src/interchange/text/lift.ts";
import { playRows } from "../../src/interchange/text/rows.ts";
import { GOATTRACKER_RULES, packedRules } from "../../src/interchange/text/rules.ts";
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
const last = (list) => list[list.length - 1];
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
  it("closes the gate at the end of each round when the loop begins with a gate off", () => {
    // The loop begins with the second pattern in call 12. Its rows: gate off, a new pitch, an attack (call 24), a new pitch.
    const at = { kind: "portamento", rate: "immediate", lasts: "row" }, song = project({ rows: [[on(48, 1), held()]] });
    song.patterns.push({ id: 1, rows: [off(), glide(50, at), on(48, 1), glide(53, at)] });
    song.subtunes[0].channels[0] = { order: [0, 1].map((pattern) => ({ pattern, repeat: 1, transpose: 0 })), loop: { entry: 1 } };
    const calls = registers(writeText(lift(song, NO_RESTS)).text).map((r) => Buffer.from(r, "hex")), start = calls.findIndex((r) => r[4] & 1);
    // The gate closes two calls before the row, until the attack of each round in calls 24, 48 and 72.
    const closed = [[10, 24], [34, 48], [58, 72]].flatMap(([from, to]) => Array.from({ length: to - from }, (_, n) => from + n));
    assert.deepEqual(calls.slice(start, start + 73).flatMap((r, n) => (r[4] & 1 ? [] : [n])), closed);
  });
  it("closes the gate with a waveform command without the gate bit, and opens it with the next one that has it", () => {
    const song = played({ rows: [[on(48, 1), held({ kind: "waveform", value: 0x14 }), held({ kind: "waveform", value: 0x21 }), held()]] });
    assert.deepEqual([5, 6, 11, 12, 19].map((n) => song.calls[n].control), [0x41, 0x14, 0x14, 0x21, 0x21]);
  });
  it("does not lower the notes of an instrument for one note whose table goes above the highest pitch", () => {
    // 30 semitones up in the first step: from C-4 to F#6 (pitch 78). The note goes on to C#7, from where it would be too high.
    const song = played({ rows: [[on(48, 1), glide(85, { kind: "portamento", rate: "immediate", lasts: "row" }), on(85, 1), held()]], tables: { wave: [wave(0x41, { rel: 30 }), wave(0x41), { kind: "end" }] } });
    // 440 Hz x 2^((78 - 57) / 12) = 1479.98 Hz; x 2^24 / 985248 is 25201.
    assert.equal(Math.abs(song.calls[1].freq - 25201) <= 8, true, `${song.calls[1].freq}`);
  });
  it("names a second waveform beside noise", () => {
    const song = played({ rows: [[on(48, 1), held({ kind: "waveform", value: 0x85 & 0xf1 | 0x10 }), held()]] });
    assert.deepEqual(codes(song.losses), ["noise with a second waveform"]);
  });
});

describe("lift: the instrument's vibrato after rows with a command", () => {
  const units = (value) => ({ unit: "register", value });
  const shape = { depth: units(64), callsPerDirection: 4, firstCalls: 2 };
  const glideTo = (pitch) => ({ ...on(pitch, 1, { kind: "portamento", rate: { unit: "register", value: 2000 }, lasts: "row" }), note: { kind: "on", pitch, restart: false } });
  it("goes on resting at the starts of the rows after a glide that ends within its row", () => {
    // Rows of 5 and 7 calls; they begin in the calls 5, 12, 17, 24, 29 and so on. The glide comes while the table still holds.
    const rows = [on(48, 1, { kind: "tempo", scope: "all", cycle: [5, 7] }), glideTo(50), ...Array.from({ length: 10 }, () => held({ kind: "vibrato", shape, lasts: "row" }))];
    const freq = played({ rows: [rows], tables: { wave: [wave(0x41), wave(0x41, "hold", 5), wave(0x41, { rel: 0 }), { kind: "end" }] } }, GOATTRACKER_RULES).column("freq", 0, 66);
    assert.deepEqual(freq.flatMap((f, n) => (n > 24 && f === freq[n - 1] ? [n] : [])), [29, 36, 41, 48, 53, 60, 65], freq.join(" "));
  });
  it("counts no call of a row with a command for the delay", () => {
    // The table holds the pitch for eight calls, more than the delay of five, while the slide of the row has the voice.
    const slid = on(48, 1, { kind: "slide", direction: "up", rate: { unit: "register", value: 0 }, lasts: "row" });
    const freq = played({ rows: [[slid, held(), held(), held()]], instruments: [instrument(1, { vibrato: { shape, delay: 5 } })], tables: { wave: [wave(0x41), wave(0x41, "hold", 7), wave(0x41, { rel: 0 }), { kind: "end" }] } }, GOATTRACKER_RULES).column("freq", 0, 24);
    const first = freq.findIndex((f, n) => n > 1 && f !== freq[n - 1]);
    assert.equal(first >= 15, true, `${first}: ${freq.join(" ")}`);
  });
});

describe("lift: pitch after a wave table command", () => {
  it("counts a step beside the note from the note, whatever an earlier table left sounding", () => {
    // The first command leaves the octave above; the second one leaves the note. A glide to the octave above starts there.
    const table = (position) => ({ kind: "table", table: "wave", ref: { table: 0, position } });
    const glideUp = { kind: "portamento", rate: { unit: "register", value: 160 }, lasts: "row" };
    const rows = [on(36, 1), held(table(2)), held(table(4)), { ...on(48, 1, glideUp), note: { kind: "on", pitch: 48, restart: false } }, held(glideUp)];
    const song = played({ rows: [rows], tables: { wave: [wave(0x41), { kind: "end" }, wave(0x41, { rel: 12 }), { kind: "end" }, wave(0x41, { rel: 0 }), { kind: "end" }] } }, GOATTRACKER_RULES);
    const freq = song.column("freq", 0, 40);
    assert.equal(new Set(freq.slice(16, 40)).size > 4, true, freq.join(" "));
  });
});

describe("lift: several calls in a frame", () => {
  it("says rows that are no whole number of frames in calls", () => {
    // Two calls in a frame and rows of three calls: a new note every third call.
    const first = on(48, 1, { kind: "tempo", scope: "all", cycle: [3] });
    const song = played({ callsPerFrame: 2, rows: [[first, on(60, 1), on(48, 1), on(60, 1), on(48, 1), on(60, 1)]] }, GOATTRACKER_RULES);
    const freq = song.column("freq", 2, 20), changes = freq.flatMap((f, n) => (n && f !== freq[n - 1] ? [n] : []));
    assert.match(song.text, /call_rate: 100\.2/);
    assert.deepEqual([...new Set(changes.slice(1).map((n, k) => n - changes[k]))], [3], freq.join(" "));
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
    const row = on(48, 1), [slow, quick] = [9, 6].map((calls) => on(48, 1, { kind: "tempo", scope: "all", cycle: [calls] }));
    const song = played({ rows: [[row, row, row, row, slow, quick]] });
    assert.match(song.text, /frames: \[6\]/);
    assert.deepEqual(calls(song).slice(0, 7), [0, 6, 12, 18, 24, 33, 39]);
  });
});

const swept = instrument(1, { tables: { wave: { table: 0, position: 0 }, pulse: { table: 1, position: 0 } } });
describe("lift: pulse", () => {
  it("passes the end of the range with a sweep that goes on from the width of the note before", () => {
    const down = { pulse: [{ kind: "pulse", set: 100, calls: 1 }, { kind: "end" }, { kind: "pulse", add: -30, calls: 20 }, { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), on(50, 2), held()]], instruments: [swept, { ...swept, id: 2, tables: { ...swept.tables, pulse: { table: 1, position: 2 } } }], tables: down });
    // The second note is call 6; its first step acts in call 7: 100 less 30 in each call, modulo 4096.
    assert.deepEqual(song.column("width", 6, 13), [100, 70, 40, 10, 4076, 4046, 4016]);
  });
  const sweep = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 32, calls: 40 }, { kind: "end" }] };
  const rows = [[on(48, 1), ...Array.from({ length: 11 }, () => held())]];
  it("starts the table one call after the gate", () => {
    const song = played({ rows, instruments: [swept], tables: sweep });
    // Every width of the song is a multiple of 16, so the player writes the same byte $VW to both registers: $W00 | $VW.
    assert.deepEqual(song.column("width", 1, 5), [0x404, 0x424, 0x444, 0x464]);
    assert.deepEqual(codes(song.losses), []);
  });
  it("keeps the widths of a song in which one is no multiple of 16", () => {
    const odd = { pulse: [{ kind: "pulse", set: 1030, calls: 1 }, { kind: "pulse", add: 32, calls: 40 }, { kind: "end" }] };
    assert.deepEqual(played({ rows, instruments: [swept], tables: odd }).column("width", 1, 4), [1030, 1062, 1094]);
  });
  it("goes on with the pulse table of the note before when an instrument has none, after one call without a step", () => {
    const odd = { pulse: [{ kind: "pulse", set: 1030, calls: 1 }, { kind: "pulse", add: 32, calls: 40 }, { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), on(50, 2), held()]], instruments: [swept, instrument(2)], tables: odd });
    // The sweep does not rest in the restart: 1030 + 4 x 32 = 1158 in call 5. The attack is call 6, and the next step comes in call 7.
    assert.deepEqual(song.column("width", 6, 10), [1158, 1190, 1222, 1254]);
  });
  it("keeps the width of a note without a pulse, and gives the next pulse what the table has done by then", () => {
    const odd = { wave: [wave(0x41), { kind: "end" }, wave(0x81), { kind: "end" }], pulse: [{ kind: "pulse", set: 1030, calls: 1 }, { kind: "pulse", add: 32, calls: 40 }, { kind: "end" }] };
    const noise = instrument(2, { tables: { wave: { table: 0, position: 2 } } });
    const song = played({ rows: [[on(48, 1), on(50, 2), on(50, 2), on(48, 3), held()]], instruments: [swept, noise, instrument(3)], tables: odd });
    // Each attack (calls 6, 12 and 18) rests, every other call adds 32: 1030 + (19 - 1 - 3) x 32 = 1510 in call 19.
    assert.deepEqual(song.column("width", 19, 22), [1510, 1542, 1574]);
    assert.equal(/voice_2_2/.test(song.text), false, song.text);
  });
  it("counts the rests of the player while a note without a pulse sounds", () => {
    const odd = { wave: [wave(0x41), { kind: "end" }, wave(0x81), { kind: "end" }], pulse: [{ kind: "pulse", set: 1030, calls: 1 }, { kind: "pulse", add: 32, calls: 40 }, { kind: "end" }] };
    const noise = instrument(2, { tables: { wave: { table: 0, position: 2 } } }), song = project({ rows: [[on(48, 1), on(50, 2), held()]], instruments: [swept, noise, instrument(3)], tables: odd });
    song.patterns.push({ id: 1, rows: [on(48, 3), held()] });
    song.subtunes[0].channels[0].order.push({ pattern: 1, repeat: 1, transpose: 0 });
    const calls = registers(writeText(lift(song, GOATTRACKER_RULES)).text).map((r) => Buffer.from(r, "hex")), start = calls.findIndex((r) => r[4] & 1);
    // Calls 2 to 19 without the attacks (6, 18), the reads of a row (4, 10, 16) and the last row of the pattern (12): 1030 + 12 x 32.
    assert.deepEqual([19, 20, 21].map((n) => calls[start + n].readUInt16LE(2) & 4095), [1414, 1446, 1478]);
  });
  it("catches up with a sweep that has passed the end of the range in the meantime", () => {
    const fast = { wave: [wave(0x41), { kind: "end" }, wave(0x81), { kind: "end" }], pulse: [{ kind: "pulse", set: 1030, calls: 1 }, { kind: "pulse", add: 200, calls: 14 }, { kind: "end" }] };
    const noise = instrument(2, { tables: { wave: { table: 0, position: 2 } } });
    const song = played({ rows: [[on(48, 1), on(50, 2), on(50, 2), on(48, 3), held()]], instruments: [swept, noise, instrument(3)], tables: fast });
    // All 14 steps are over in call 19: 1030 + 14 x 200 = 3830. The noise has kept a width of at most 1830, and what is
    // missing from there, more than half of the range, is said as a step down that passes its end.
    assert.deepEqual(song.column("width", 19, 22), [3830, 3830, 3830]);
  });
  const standing = (call) => call % 6 === 4, moves = (to) => Array.from({ length: to - 1 }, (_, k) => k + 2).filter((call) => !standing(call)).length;
  it("lets a sweep stand still in the call of each row in which the player reads the next one", () => {
    const song = played({ rows, instruments: [swept], tables: sweep }, GOATTRACKER_RULES);
    // The rows are read in calls 4, 10, 16 ...: 40 steps from call 2 on end in call 49. The width goes to both bytes: $900 is $909.
    song.calls.slice(2, 54).forEach(({ width }, n) => assert.equal(Math.abs(width - (1024 + 32 * Math.min(40, moves(n + 2))) * 257 / 256) <= 1, true, `call ${n + 2}`));
    assert.deepEqual(codes(song.losses), []);
  });
  it("gives a sweep with more rests than a table should say its mean speed, so that it ends in the same call", () => {
    const long = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 8, calls: 160 }, { kind: "pulse", add: 0, calls: 1 }, { kind: "pulse", add: 8, calls: 160 }, { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 69 }, () => held())]], instruments: [{ ...swept, gateLead: 2 }], tables: { ...long, wave: [wave(0x41), { kind: "end" }] } }, { ...GOATTRACKER_RULES, widthByte: false });
    // 321 steps from call 2 on end in call 387 at 1024 + 320 x 8 = 3584. The speed of the text is rounded to 1/256 of a unit.
    assert.equal(Math.abs(song.calls[387].width - 3584) <= 1, true);
    assert.equal(song.calls[385].width < 3584, true);
    assert.equal(song.calls.slice(2, 190).every(({ width }, n) => Math.abs(width - (1024 + 8 * moves(n + 2))) <= 9), true);
    assert.deepEqual(codes(song.losses), ["pulse sweep without the rest of each row"]);
  });
  it("lets a sweep that is longer than its note stand still in each row", () => {
    // A note of 4 rows and then one of 2: both end within the sweep, so they share one table, whose loop is a row.
    const long = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 16, calls: 120 }, { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), held(), held(), held(), on(48, 1), held(), on(48, 1)]], instruments: [swept], tables: long }, GOATTRACKER_RULES);
    for (const [start, calls] of [[0, 22], [24, 10]]) song.calls.slice(start + 2, start + calls).forEach(({ width }, n) => assert.equal(Math.abs(width - (1024 + 16 * moves(n + 2)) * 257 / 256) <= 1, true, `call ${start + n + 2}`));
    assert.equal(song.text.match(/pulsetable:/g).length, 1, song.text);
    assert.deepEqual(codes(song.losses).filter((code) => /rest of each row/.test(code)), []);
  });
  it("takes the rests of a sweep from the lengths of its own rows", () => {
    const long = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 16, calls: 120 }, { kind: "end" }] }, tempo = (calls) => ({ kind: "tempo", scope: "all", cycle: [calls] });
    // Rows of 10 and 4 calls in a song whose rows last 6: read in calls 8 and 12, and in calls 8 and 18 of a note with two rows of 10.
    const ends = [on(48, 1, tempo(6)), held(), held(), held(), held(), on(48, 1), held()];
    const widths = (rows, rests) => {
      const song = played({ rows: [[...rows, ...ends]], instruments: [swept], tables: long }, GOATTRACKER_RULES);
      for (let call = 2, moved = 0; call < 12; call++) { if (!rests.includes(call)) moved++; assert.equal(Math.abs(song.calls[call].width - (1024 + 16 * moved) * 257 / 256) <= 1, true, `call ${call}`); }
    };
    widths([on(48, 1, tempo(10)), held(tempo(4))], [8, 12]);
    widths([on(48, 1, tempo(10)), held()], [8, 18]);
  });
  it("rests once more in the first call of the last row of a pattern", () => {
    const long = { pulse: [{ kind: "pulse", set: 1024, calls: 1 }, { kind: "pulse", add: 16, calls: 120 }, { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), held(), held()]], instruments: [swept], tables: long }, GOATTRACKER_RULES);
    // The last row begins in call 12. Rests: calls 4, 10 and 12, so 1024 + 7 x 16 = 1136 in call 11 and 12, and one step more in call 13.
    [1136, 1136, 1152, 1152, 1168, 1184].forEach((width, n) => assert.equal(Math.abs(song.calls[9 + n].width - width * 257 / 256) <= 1, true, `call ${9 + n}`));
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
    assert.deepEqual(song.column("width", 1, 8), [0x404, 0x424, 0x444, 0x444, 0x464, 0x484, 0x484]);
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
  it("says a long sweep that passes the end of the range many times", () => {
    // 24 sweeps of 127 calls pass the end of the range about 95 times, which takes about 190 steps.
    const sweeps = { filter: [{ kind: "filter", mode: 0x10, resonance: 15, route: 1, calls: 1 }, { kind: "filter", set: 0 }, ...Array.from({ length: 24 }, () => ({ kind: "filter", add: 126, calls: 127 })), { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 220 }, () => held())]], instruments: [filtered], tables: sweeps });
    assert.deepEqual(codes(song.losses).filter((code) => /end of its range/.test(code)), []);
    // Near the end the cutoff still rises and starts again at the other end.
    const late = song.column("cutoff", 1100, 1200);
    assert.equal(late.some((value, n) => n && value < late[n - 1]), true, late.join(" "));
  });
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
  it("stops the table and routes no voice after the command that says so", () => {
    const song = played({ rows: [[on(48, 1), held({ kind: "filter", resonance: 0, route: 0 }), held()]], instruments: [filtered], tables: table });
    // The row begins in call 6, where the filter has already moved to 400 + 5 x 8.
    assert.deepEqual(song.column("cutoff", 5, 10), [432, 440, 440, 440, 440]);
    assert.deepEqual(song.column("route", 5, 9), [1, 1, 0, 0]);
  });
  it("routes no voice after that command behind the end of the table", () => {
    const fixed = { filter: [...table.filter.slice(0, 2), { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), held({ kind: "filter", resonance: 0, route: 0 }), held()]], instruments: [filtered], tables: fixed });
    assert.deepEqual([song.column("cutoff", 5, 9), song.column("route", 5, 9), song.column("resonance", 5, 9)], [[400, 400, 400, 400], [1, 1, 0, 0], [15, 15, 0, 0]]);
  });
  it("lets a loop drift out of the range after some rounds and come back at the other end", () => {
    // Up 64 x 4, down 32 x 4 from 1400: 128 more in each round of 8 calls. The peak passes 2047 in the fifth round.
    const drift = { filter: [table.filter[0], { kind: "filter", set: 2800 }, { kind: "filter", add: 128, calls: 4 }, { kind: "filter", add: -64, calls: 4 }, { kind: "jump", jump: 2 }] };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 29 }, () => held())]], instruments: [filtered], tables: drift });
    const expected = [1400];
    for (let n = 0; n < 170; n++) expected.push((expected[n] + (n % 8 < 4 ? 64 : -32) + 2048) % 2048);
    assert.deepEqual(song.column("cutoff", 1, 172), expected);
  });
  it("begins another table when a loop drifts out of the range after more rounds than a table can say", () => {
    // Up 32, down 24 from 1960: 8 more in each round of 2 calls, so that 256 rounds would come back to the first cutoff.
    const drift = { filter: [table.filter[0], { kind: "filter", set: 3920 }, { kind: "filter", add: 64, calls: 1 }, { kind: "filter", add: -48, calls: 1 }, { kind: "jump", jump: 2 }] };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 9 }, () => held())]], instruments: [filtered], tables: drift });
    const expected = [1960];
    for (let n = 0; n < 55; n++) expected.push((expected[n] + (n % 2 ? -24 : 32) + 2048) % 2048);
    assert.deepEqual(song.column("cutoff", 1, 57), expected);
  });
  it("goes into the second round of a song with what the first one has left", () => {
    // The filter of voice 1 starts in the last row. The song begins without one, and its second round with that of the first.
    const late = [on(48, 1), held(), held(), on(50, 2)], fixed = { filter: [...table.filter.slice(0, 2), { kind: "end" }] };
    const plain = { ...instrument(1), id: 1 }, song = played({ rows: [late], instruments: [plain, { ...filtered, id: 2 }], tables: fixed });
    // Calls 0 to 23 are the first round, 24 to 47 the second. The note of call 18 sets the filter in call 19.
    assert.deepEqual([18, 19, 24, 30, 42, 47].map((n) => song.calls[n].route), [0, 1, 1, 1, 1, 1]);
    assert.deepEqual([19, 24, 30, 47].map((n) => song.calls[n].cutoff), [400, 400, 400, 400]);
  });
  it("lets the table of a note go on from the cutoff that another voice sets in the same call", () => {
    const first = [table.filter[0], { kind: "filter", set: 800 }, { kind: "filter", add: -32, calls: 120 }, { kind: "end" }], two = { filter: [...first, { kind: "filter", mode: 0x20, resonance: 8, route: 2, calls: 1 }, { kind: "filter", add: 0, calls: 1 }, { kind: "end" }] };
    const other = instrument(2, { tables: { wave: { table: 0, position: 0 }, filter: { table: 2, position: 4 } } });
    const song = played({ rows: [[on(48, 1), held({ kind: "filter", cutoff: 64 }), held()], [held(), on(60, 2), held()]], instruments: [filtered, other], tables: two });
    // The table of voice 2 sets no cutoff: from call 7 on it keeps the 32 of the command. (Its note says them one call early.)
    assert.deepEqual(song.column("cutoff", 7, 11), [32, 32, 32, 32]);
    assert.deepEqual(song.column("resonance", 7, 9), [8, 8]);
  });
  it("starts no table when a later voice stops the filter in the same call", () => {
    const song = played({ rows: [[on(48, 1), held(), held()], [on(60, 2, { kind: "filter", resonance: 0, route: 0 }), held(), held()]], instruments: [filtered, instrument(2)], tables: table });
    assert.deepEqual(song.column("route", 1, 8), [0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(song.column("resonance", 1, 8), [0, 0, 0, 0, 0, 0, 0]);
  });
  it("leaves out a cutoff that the first entry of a table writes over in the same call", () => {
    const fixed = { filter: [{ kind: "filter", set: 800 }, { kind: "filter", add: 16, calls: 20 }, { kind: "end" }, ...table.filter] }, own = instrument(1, { tables: { wave: { table: 0, position: 0 }, filter: { table: 2, position: 3 } } });
    const song = played({ rows: [[on(48, 1), held({ kind: "filter", cutoff: 64 }), held()], [on(60, 2), held({ kind: "table", table: "filter", ref: { table: 2, position: 0 } }), held()]], instruments: [own, instrument(2)], tables: fixed });
    assert.deepEqual(song.column("cutoff", 7, 11), [400, 408, 416, 424]);
    assert.equal(/cutoff: 32/.test(song.text), false, song.text);
  });
  it("starts again at the other end also after a command has set the cutoff of a sweep", () => {
    const down = { filter: [table.filter[0], { kind: "filter", set: 800 }, { kind: "filter", add: -32, calls: 120 }, { kind: "end" }] };
    const song = played({ rows: [[on(48, 1), held({ kind: "filter", cutoff: 64 }), held(), held()]], instruments: [filtered], tables: down });
    // 400 down by 16 to 336 in call 5 and 320 in call 6. The command of that call is heard in call 7: 32 - 16, and then past 0.
    assert.deepEqual(song.column("cutoff", 5, 11), [336, 320, 16, 0, 2032, 2016]);
  });
  it("gives an instrument a variant for what the filter did before, when that comes in many rows", () => {
    // Voice 1 starts its filter after three other ones, each of them five times or more. The cutoff of the note before stays for the first call.
    const fixed = [800, 400, 600, 1000].flatMap((set, n) => [{ kind: "filter", mode: 0x10, resonance: 15 - n, route: 1, calls: 1 }, { kind: "filter", set }, { kind: "end" }]);
    const instruments = [0, 1, 2, 3].map((n) => instrument(n + 1, { tables: { wave: { table: 0, position: 0 }, filter: { table: 2, position: 3 * n } } }));
    const round = [1, 2, 1, 3, 1, 4].map((id) => on(48, id)), song = played({ rows: [Array.from({ length: 6 }, () => round).flat()], instruments, tables: { filter: fixed } });
    assert.deepEqual([6, 12, 18, 24, 30, 36].map((n) => song.column("cutoff", n, n + 2)), [[400, 200], [200, 400], [400, 300], [300, 400], [400, 500], [500, 400]]);
    // Only the first note of the song has another state before it.
    assert.equal(song.text.match(/set:/g)?.length, 1, song.text);
  });
  it("begins again at the other end when a sweep passes the end of the range", () => {
    const wide = { filter: [...table.filter.slice(0, 2), { kind: "filter", add: 592, calls: 1 }, { kind: "jump", jump: 2 }] };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 59 }, () => held())]], instruments: [filtered], tables: wide });
    // 592 / 2 = 296 in eleven bits, for ever.
    assert.deepEqual(song.column("cutoff", 1, 340), Array.from({ length: 339 }, (_, n) => (400 + 296 * n) % 2048));
  });
});

describe("lift: movement of the pitch", () => {
  const units = (value) => ({ unit: "register", value });
  const slide = (value) => ({ kind: "slide", direction: "up", rate: units(value), lasts: "row" });
  const to = (rate) => ({ kind: "portamento", rate, lasts: "row" });
  it("moves a slide for its row and keeps the pitch afterwards", () => {
    const song = played({ rows: [[on(48, 1), held(slide(60)), held(), held()]] }, GOATTRACKER_RULES);
    // The row begins in call 6, which rests. The other five calls move by 60.
    assert.deepEqual(song.column("freq", 5, 14), [4455, 4455, 4515, 4575, 4635, 4695, 4755, 4755, 4755]);
    assert.deepEqual(codes(song.losses), []);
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
  it("counts the delay of a vibrato from behind the last call in which equal steps of the table set the pitch", () => {
    // Calls 1 to 3 set the pitch, the last two of them with equal steps. Three calls of delay: the first move comes in call 7.
    const shape = { depth: units(20), callsPerDirection: 3, firstCalls: 1 }, tables = { wave: [wave(0x41), wave(0x40), wave(0x40), { kind: "end" }] };
    const song = played({ tempo: [9], rows: [[on(48, 1), held(), held()]], instruments: [instrument(1, { vibrato: { shape, delay: 3 } })], tables });
    assert.deepEqual(song.column("freq", 1, 9), [4455, 4455, 4455, 4455, 4455, 4455, 4475, 4455]);
  });
  it("rests the vibrato of an instrument at the starts of the rows of its note, whatever most rows of the song last", () => {
    // Eight rows of 6 calls, then a note in rows of 9. It begins in call 48; five calls of delay behind the table, then the
    // vibrato moves, except in the calls 9 and 18 of the note, which begin its rows.
    const tempo = (calls) => ({ kind: "tempo", scope: "all", cycle: [calls] }), rows = [on(48, 1, tempo(6)), ...Array.from({ length: 7 }, () => held()), on(48, 1, tempo(9)), held(), held()];
    const shape = { depth: units(64), callsPerDirection: 4, firstCalls: 2 };
    const song = played({ rows: [rows], instruments: [instrument(1, { vibrato: { shape, delay: 5 } })] }, GOATTRACKER_RULES);
    const moves = [0, 0, 0, 0, 0, 0, 1, 2, 2, 1, 0, -1, -2, -1, 0, 1, 2, 2, 1];
    assert.deepEqual(song.column("freq", 49, 68), moves.map((n) => 4455 + 64 * n));
  });
  it("says the first rests of a vibrato whose rows take too long a table, and names the others", () => {
    // Eight rows of 6 calls, then a note in rows of 50, from call 48 on. Fifteen calls of delay: the first move is call 17.
    const tempo = (calls) => ({ kind: "tempo", scope: "all", cycle: [calls] }), rows = [on(48, 1, tempo(6)), ...Array.from({ length: 7 }, () => held()), on(48, 1, tempo(50)), held(), held()];
    const shape = { depth: units(64), callsPerDirection: 4, firstCalls: 2 };
    const song = played({ rows: [rows], instruments: [instrument(1, { vibrato: { shape, delay: 15 } })] }, GOATTRACKER_RULES);
    const freq = song.column("freq", 48, 198);
    assert.deepEqual(freq.slice(15, 20), [4455, 4455, 4519, 4583, 4519]);
    assert.deepEqual([50, 100].map((call) => freq[call] - freq[call - 1]), [0, 0]);
    assert.equal(codes(song.losses).includes("vibrato without the rest of each row"), true);
  });
  it("ends a slide with the vibrato of the instrument in a long row", () => {
    // Eight rows of 6 calls, then rows of 50: a note from call 48 on, a slide, and a row without a command from call 148 on.
    const tempo = (calls) => ({ kind: "tempo", scope: "all", cycle: [calls] }), rows = [on(48, 1, tempo(6)), ...Array.from({ length: 7 }, () => held()), on(48, 1, tempo(50)), held(slide(5)), held(), held()];
    const shape = { depth: units(64), callsPerDirection: 4, firstCalls: 2 };
    const song = played({ rows: [rows], instruments: [instrument(1, { vibrato: { shape, delay: 0 } })] }, GOATTRACKER_RULES);
    const moves = song.column("freq", 148, 178).map((f, n, all) => f - all[n - 1]).slice(1);
    assert.equal(moves.every((m) => Math.abs(m) === 64), true, moves.join(" "));
  });
  it("keeps the rests of two alternating row lengths when the last row of the note has another", () => {
    // Rows of 5 and 7 calls, and a last one of 30: they begin in the calls 5, 12, 17, 24 and so on.
    const shape = { depth: units(64), callsPerDirection: 4, firstCalls: 2 }, length = (cycle) => ({ kind: "tempo", scope: "all", cycle });
    const rows = [on(48, 1, length([5, 7])), ...Array.from({ length: 14 }, () => held()), held(length([30])), on(48, 1)];
    const freq = played({ rows: [rows], instruments: [instrument(1, { vibrato: { shape, delay: 0 } })] }, GOATTRACKER_RULES).column("freq", 0, 66);
    assert.deepEqual(freq.flatMap((f, n) => (n > 24 && f === freq[n - 1] ? [n] : [])), [29, 36, 41, 48, 53, 60, 65], freq.join(" "));
  });
  it("rests a vibrato beside a wave table at the starts of the rows when two row lengths alternate", () => {
    // Rows of 5 and 7 calls: they begin in the calls 5, 12, 17, 24, 29 and so on. The table sets a pitch in two of three
    // calls, and the vibrato moves in the third one, the calls 2, 5, 8 and so on, unless a row begins there.
    const shape = { depth: units(64), callsPerDirection: 4, firstCalls: 2 }, trill = { kind: "vibrato", shape, lasts: "row" };
    const first = on(48, 1, { kind: "tempo", scope: "all", cycle: [5, 7] }), rows = [first, held(), ...Array.from({ length: 10 }, () => held(trill))];
    const song = played({ rows: [rows] , tables: { wave: [wave(0x41), wave(0x41, { rel: 12 }, 1), { kind: "jump", jump: 0 }] } }, GOATTRACKER_RULES);
    const freq = song.column("freq", 0, 66), starts = [12, 17, 24, 29, 36, 41, 48, 53, 60, 65], beside = freq.flatMap((_, n) => (n >= 12 && n % 3 === 2 ? [n] : []));
    assert.deepEqual(beside.filter((n) => freq[n] === freq[n - 1]), beside.filter((n) => starts.includes(n)));
  });
  it("keeps the period of a vibrato in semitones through a long note", () => {
    // An eighth of the way from C-4 (4455) to C#4 (4720) in each call: 33 units, turning every 6 calls around the note.
    const shape = { depth: { unit: "semitone", shift: 3 }, callsPerDirection: 6, firstCalls: 3 };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 19 }, () => held())]], instruments: [instrument(1, { vibrato: { shape, delay: 0 } })] });
    const swing = [1, 2, 3, 2, 1, 0, -1, -2, -3, -2, -1, 0].map((n) => 4455 + 33 * n);
    assert.deepEqual(song.column("freq", 2, 119), Array.from({ length: 117 }, (_, n) => swing[n % 12]));
  });
  it("moves a slide on a note from the call behind its wave table on", () => {
    const song = played({ rows: [[on(48, 1, slide(60)), held(), held()]] });
    assert.deepEqual(song.column("freq", 1, 8), [4455, 4515, 4575, 4635, 4695, 4695, 4695]);
  });
  it("counts on for a vibrato through a row with a vibrato command without a shape", () => {
    const shape = { depth: units(20), callsPerDirection: 4, firstCalls: 2 }, trill = { kind: "vibrato", shape, lasts: "row" };
    const song = played({ rows: [[on(48, 1), held(trill), held({ ...trill, shape: null }), held(trill), held()]] });
    // The counter of the player begins with 0, adds 2 in each call and turns above 2; an odd value goes down. The first row
    // with the shape takes it to 3. In the row without one it turns above 0: 254, 0, 2, 255, 1, 0. So the last row is like the first.
    const moves = (from) => song.column("freq", from, from + 7).map((f, n, all) => f - all[n - 1]).slice(1);
    assert.deepEqual([moves(5), moves(11), moves(17)], [[20, 20, -20, -20, -20, -20], [0, 0, 0, 0, 0, 0], [20, 20, -20, -20, -20, -20]]);
  });
  it("plays a vibrato with an odd number of calls in each direction, and keeps what it leaves", () => {
    // The counter of the player turns behind its limit 1: up once, down three times, up three times.
    const shape = { depth: units(20), callsPerDirection: 3, firstCalls: 1 }, trill = { kind: "vibrato", shape, lasts: "row" };
    const song = played({ tempo: [9], rows: [[on(48, 1), held(trill), held(), held()]] });
    assert.deepEqual(song.column("freq", 8, 20), [4455, 4475, 4455, 4435, 4415, 4435, 4455, 4475, 4455, 4435, 4435, 4435]);
    // On a note it begins in the call behind the wave table.
    assert.deepEqual(played({ tempo: [9], rows: [[on(48, 1, trill), held()]] }).column("freq", 1, 8), [4455, 4475, 4455, 4435, 4415, 4435, 4455]);
    // The same as the vibrato of an instrument, which waits two calls behind the one step of its wave table.
    const own = played({ tempo: [9], rows: [[on(48, 1), held(), held(), held()]], instruments: [instrument(1, { vibrato: { shape, delay: 2 } })] });
    assert.deepEqual(own.column("freq", 1, 13), [4455, 4455, 4455, 4475, 4455, 4435, 4415, 4435, 4455, 4475, 4455, 4435]);
  });
  it("starts the vibrato of an instrument anew behind a wave table command", () => {
    // Up 3, down 6 around the note, from the call behind the first step of the wave table on.
    const shape = { depth: units(20), callsPerDirection: 6, firstCalls: 3 }, tables = { wave: [wave(0x41), { kind: "end" }, wave(0x41, { rel: 12 }), { kind: "end" }] };
    const command = { kind: "table", table: "wave", ref: { table: 0, position: 2 } };
    const song = played({ rows: [[on(48, 1), held(command), held(), held()]], instruments: [instrument(1, { vibrato: { shape, delay: 0 } })], tables });
    // The command comes in call 6: C-5 (8910) for one call, then the vibrato from its beginning, also through the next rows.
    const swing = [0, 20, 40, 60, 40, 20, 0, -20, -40, -60, -40, -20];
    assert.deepEqual(song.column("freq", 6, 22), Array.from({ length: 16 }, (_, n) => 8910 + swing[n % 12]));
  });
  it("leaves the counter of the vibrato alone for an instrument whose vibrato has the speed 0", () => {
    const shape = { depth: units(20), callsPerDirection: 4, firstCalls: 2 }, trill = { kind: "vibrato", shape, lasts: "row" };
    const song = played({ rows: [[on(48, 1), held(), held(trill), held()]], instruments: [instrument(1, { vibrato: { shape: { ...shape, depth: units(0) }, delay: 0 } })] });
    assert.deepEqual(song.column("freq", 11, 18), [4455, 4475, 4495, 4475, 4455, 4435, 4415]);
  });
  it("lets a portamento at once wait for the slides of a wave table that runs, also for those without a speed", () => {
    // The table plays the octave twice, the note, and then four commands: two slides by 8 and two that only keep the pitch.
    const up = (rate) => ({ kind: "command", command: { kind: "slide", direction: "up", rate, lasts: "row" } }), tables = { wave: [wave(0x41, { rel: 12 }), wave(0x41, { rel: 12 }), wave(0x41), up(units(8)), up(units(8)), up(null), up(null), { kind: "jump", jump: 2 }] };
    const song = played({ rows: [[on(48, 1), glide(52, { kind: "portamento", rate: "immediate", lasts: "row" }), held()]], tables });
    // The row begins in call 6, in the third command. The table plays the new note, E-4 (5613), in call 8.
    assert.deepEqual(song.column("freq", 3, 13), [4455, 4463, 4471, 4471, 4471, 5613, 5621, 5629, 5629, 5629]);
  });
  it("lets a vibrato of a held note rest in the first call of each row", () => {
    // 2 up, 4 down, 4 up ... by 64, in five of six calls. Its round is 8 moves in rows of 5: 8 rows, more than twelve steps.
    const trill = { kind: "vibrato", shape: { depth: units(64), callsPerDirection: 4, firstCalls: 2 }, lasts: "row" };
    const song = played({ rows: [[on(48, 1), ...Array.from({ length: 11 }, () => held(trill))]] }, GOATTRACKER_RULES);
    const expected = [4455];
    for (let call = 7, k = 0; call < 54; call++) expected.push(last(expected) + (call % 6 === 0 ? 0 : (k++ + 2) % 8 < 4 ? 64 : -64));
    assert.deepEqual(song.column("freq", 6, 54), expected);
  });
  it("goes from a slide to the note of the next row at once", () => {
    const song = played({ rows: [[on(48, 1), held(slide(60)), glide(50, to("immediate")), held()]] });
    assert.deepEqual(song.column("freq", 10, 15), [4755, 4815, 5001, 5001, 5001]);
  });
  it("keeps the part of the way of a glide whose rows end before the note", () => {
    const song = played({ rows: [[on(48, 1), glide(50, to(units(50))), held(), held()]] });
    assert.deepEqual(song.column("freq", 5, 14), [4455, 4505, 4555, 4605, 4655, 4705, 4755, 4755, 4755]);
  });
  it("moves once for a slide at the end of a wave table", () => {
    const steps = { wave: [wave(0x41), { kind: "command", command: { kind: "slide", direction: "down", rate: { unit: "semitone", shift: 2 }, lasts: "row" } }, { kind: "end" }] };
    // A semitone from C-4 (4455) is 265 units in the pitch table of the tracker, a quarter of that 66.
    assert.deepEqual(played({ rows: [[on(48, 1), held()]], tables: steps }).column("freq", 1, 5), [4455, 4389, 4389, 4389]);
  });
  it("lets the vibrato of an instrument move in the waits of a wave table that loops", () => {
    const shape = { depth: units(20), callsPerDirection: 4, firstCalls: 2 };
    const song = played({ rows: [[on(48, 1), held(), held()]], instruments: [instrument(1, { vibrato: { shape, delay: 0 } })], tables: { wave: [wave(0x41), wave(0x41, "hold", 1), { kind: "jump", jump: 0 }] } });
    assert.deepEqual(song.column("freq", 1, 8), [4455, 4475, 4495, 4455, 4475, 4495, 4455]);
  });
  it("names a command of a wave table that the language has no word for", () => {
    const steps = { wave: [wave(0x41), { kind: "command", command: { kind: "envelope", attack: 1, decay: 2 } }, { kind: "end" }] };
    assert.deepEqual(codes(played({ rows: [[on(48, 1), held()]], tables: steps }).losses), ["envelope command in a wavetable"]);
  });
});

describe("lift: movement under a wave table that runs", () => {
  const slide = (value) => ({ kind: "slide", direction: "up", rate: { unit: "register", value }, lasts: "row" }), now = { kind: "portamento", rate: "immediate", lasts: "row" };
  // Call 1 sets the pitch; then the waveforms alternate every two calls: $21 in calls 2 and 3, $41 in calls 4 and 5.
  const shapes = { wave: [wave(0x41), wave(0x21, "hold", 1), wave(0x41, "hold", 1), { kind: "jump", jump: 1 }] };
  it("changes the pitch and goes on with the waveforms", () => {
    const song = played({ rows: [[on(48, 1), glide(50, now), held()]], tables: shapes });
    assert.deepEqual(song.column("freq", 4, 9), [4455, 4455, 5001, 5001, 5001]);
    assert.equal(hex(song.column("control", 1, 15)), "41 21 21 41 41 21 21 41 41 21 21 41 41 21");
  });
  it("slides and goes on with the waveforms", () => {
    const song = played({ rows: [[on(48, 1), held(slide(60)), held()]], tables: shapes });
    assert.deepEqual(song.column("freq", 5, 14), [4455, 4515, 4575, 4635, 4695, 4755, 4815, 4815, 4815]);
    assert.equal(hex(song.column("control", 1, 15)), "41 21 21 41 41 21 21 41 41 21 21 41 41 21");
  });
  it("changes the waveform of a table that only moves the pitch", () => {
    const steps = { wave: [wave(0x41), { kind: "command", command: slide(10) }, { kind: "jump", jump: 1 }] };
    const song = played({ rows: [[on(48, 1), held({ kind: "waveform", value: 0x25 }), held()]], tables: steps });
    assert.deepEqual(song.column("freq", 1, 10), [4455, 4465, 4475, 4485, 4495, 4505, 4515, 4525, 4535]);
    assert.equal(hex(song.column("control", 4, 10)), "41 41 25 25 25 25");
  });
  it("goes to the note in each call of a portamento in which an arpeggio waits", () => {
    // The octave comes in calls 4, 10 and 16, the note in calls 7 and 13. Call 11 waits and still belongs to the row of the portamento.
    const steps = { wave: [wave(0x41), wave(null, { rel: 12 }, 2), wave(null, { rel: 0 }, 2), { kind: "jump", jump: 1 }] };
    const song = played({ rows: [[on(48, 1), glide(50, now), held()]], tables: steps });
    assert.deepEqual(song.column("freq", 4, 17), [8910, 8910, 5001, 5001, 5001, 5001, 10001, 5001, 5001, 5001, 5001, 5001, 10001]);
  });
});

describe("lift: changes on held notes", () => {
  it("keeps a waveform command behind the end of the wave table", () => {
    const song = played({ rows: [[on(48, 1), held({ kind: "waveform", value: 0x15 }), held()]] });
    assert.equal(hex(song.column("control", 5, 11)), "41 15 15 15 15 15");
  });
  it("opens the gate again for a note whose instrument does not restart it", () => {
    const soft = instrument(1, { restart: null, start: { control: null, gate: true } });
    const song = played({ rows: [[on(48, 1), off(), held({ kind: "slide", direction: "up", rate: { unit: "register", value: 10 }, lasts: "row" }), on(50, 1), held()]], instruments: [soft] });
    // The voice has no waveform in the first call, so the list begins one call later and the second note is call 17 of it.
    assert.equal(hex(song.column("control", 14, 19)), "40 40 40 41 41");
  });
  it("leaves a voice silent whose first note has no attack", () => {
    const song = played({ rows: [[on(48, 1), held()], [glide(50, { kind: "portamento", rate: "immediate", lasts: "row" }), held()]], instruments: [instrument(1)] }, NO_RESTS, 2);
    assert.equal(song.column("control", 0, 10).every((c) => !(c & 1)), true);
  });
});

describe("lift: envelope in a hard restart", () => {
  it("leaves out an envelope command in a row that is as short as the restart", () => {
    // The second row lasts 2 calls, and the restart of the third note closes the gate in its first one.
    const tempo = (calls) => ({ kind: "tempo", scope: "all", cycle: [calls] }), adsr = { kind: "envelope", attack: 3, decay: 3 };
    const song = played({ rows: [[on(48, 1, tempo(2)), held(adsr), on(50, 1), held()]] });
    assert.equal(hex(song.column("adsr", 1, 6)), "984 f00 f00 984 984");
    assert.deepEqual(codes(song.losses), ["envelope in the hard restart"]);
  });
});

describe("playRows", () => {
  it("lists the second round of a song whose end leaves another tempo than its beginning", () => {
    const tempo = (calls) => ({ kind: "tempo", scope: "all", cycle: [calls] });
    const song = project({ rows: [[on(48, 1), on(50, 1), held(tempo(4)), held()]] });
    const { voices, drift } = playRows(song.subtunes[0], new Map(song.patterns.map((x) => [x.id, x])), 1);
    // Two rows of 6 calls and two of 4, then four of 4 in every later round.
    assert.deepEqual([voices[0].plays.map((x) => [x.start, x.calls]), voices[0].loop, drift], [[[0, [6, 6, 4, 4]], [20, [4, 4, 4, 4]]], 1, false]);
    const heard = played({ rows: [[on(48, 1), on(50, 1), held(tempo(4)), held()]] });
    // Attacks in calls 0 and 6, then in 20 and 24, 36 and 40.
    assert.deepEqual(heard.column("control", 0, 48).flatMap((c, n) => (c === 9 ? [n] : [])), [0, 6, 20, 24, 36, 40]);
  });
});

describe("playRows: a voice that begins its rows one call before another", () => {
  it("takes the length of a row from a tempo command of a voice before it that comes in the second call of the row", () => {
    const tempo = (calls, scope = "all") => ({ kind: "tempo", scope, cycle: [calls] });
    // One row of 5 calls sets the third voice one call ahead: rows in 0, 5, 11 and so on, against 0, 6, 12 of the first.
    const rows = (...list) => list.map((c) => (c ? held(c) : held()));
    const lengths = (first, third) => {
      const song = project({ rows: [first, rows(0, 0, 0), third] });
      return playRows(song.subtunes[0], new Map(song.patterns.map((x) => [x.id, x])), 3).voices.map((v) => v.plays[0].calls);
    };
    // The command of the first voice comes in call 12, the second call of the row that the third voice begins in call 11.
    assert.deepEqual(lengths(rows(0, 0, tempo(4)), rows(tempo(5, "voice"), tempo(6, "voice"), 0, 0))[2], [5, 6, 4, 4]);
    // The other way round the row of the first voice has its length before the third voice speaks.
    assert.deepEqual(lengths(rows(tempo(5, "voice"), tempo(6, "voice"), 0, 0), rows(0, 0, tempo(4)))[0], [5, 6, 6, 4]);
  });
});

describe("packedRules", () => {
  const settings = { speed: 1, hardRestartAdsr: 0x0f00, pitches: { first: 0, values: [] }, alternative: false, buffered: true, pulseOptimization: true, realtimeOptimization: true };
  it("takes the rests and the restart envelope from the settings of a packed tune", () => {
    assert.deepEqual(packedRules(settings), GOATTRACKER_RULES);
    const other = packedRules({ ...settings, hardRestartAdsr: 0xf801, pulseOptimization: false, realtimeOptimization: false });
    assert.deepEqual([other.rests, other.restart], [{ pulse: "none", pitch: "none" }, [15, 8, 0, 1]]);
  });
  it("writes the two bytes of a width apart for a player without the one-byte form", () => {
    const widths = (simplePulse) => played({ rows: [[on(48, 1), held()]], instruments: [swept], tables: { pulse: [{ kind: "pulse", set: 2048, calls: 1 }, { kind: "end" }] } }, packedRules({ ...settings, simplePulse })).column("width", 2, 4);
    assert.deepEqual([widths(true), widths(false)], [[2056, 2056], [2048, 2048]]);
  });
  it("closes the gate before the restart envelope only when the player buffers its registers and writes AD first", () => {
    const first = (fields) => /gate_first: release/.test(played({ rows: [[on(48, 1)]] }, packedRules({ ...settings, ...fields })).text);
    assert.deepEqual([first({}), first({ alternative: true }), first({ alternative: true, buffered: false })], [false, true, false]);
  });
});
