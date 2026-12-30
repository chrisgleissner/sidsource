// One original song in each project format, built from the file layout, for the mutation tests of the conversion
// verifier. The four songs hold the same structure, so that one catalogue of defects applies to all of them:
//
// - voice 1 plays the patterns A, R (one row) and B and loops to R; voice 2 plays the shared pattern C twice;
// - the lead instrument (voice 1) runs the wave program n, n+4, n+7, n, gate off, a static pulse width and a filter
//   program that routes voice 1; the bass instrument plays voice 2; a third instrument is not used;
// - the long variant plays a 64-row pattern LONG_REPEATS times before a pattern with one effect.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { goatTrackerAdapter } from "../../src/verify/native/adapters/goattracker.ts";
import { sidWizardAdapter } from "../../src/verify/native/adapters/sidwizard.ts";
import { loadCheeseCutter } from "../../src/verify/native/adapters/cheesecutter.ts";
import { loadSf2 } from "../../src/verify/native/adapters/sf2.ts";
import { C4, instrument, pattern, sng } from "./projectKit.mjs";
import { buildSwm } from "./swmKit.mjs";
import { ctFile, ctInflated, orderList, rowsToSequence } from "./ctFixtures.mjs";
import { seqBytes, sf2File } from "./sf2Fixtures.mjs";
import { buildCtPlayer } from "./ctPlayerBuild.mjs";
import { skipUnless, toolPath } from "./differentialTools.mjs";

export const ROW_CALLS = 6;
export const LONG_REPEATS = 25;
const LONG_ROWS = 64;
/** Calls before the pattern with the effect starts. */
export const LONG_CALLS = LONG_REPEATS * LONG_ROWS * ROW_CALLS;

const repeat = (n, value) => Array.from({ length: n }, () => structuredClone(value));

// ---- GoatTracker -------------------------------------------------------------------------------------------------

const gtSpec = (long) => {
  const song = {
    title: "Mutations", author: "Tester", copyright: "",
    instruments: [
      instrument("lead", { sr: 0xa5, wave: 3, pulse: 1, filter: 1 }),
      instrument("bass", { ad: 0x0a, sr: 0x89, wave: 1 }),
      instrument("spare", { ad: 0x33, wave: 1 }),
    ],
    wave: [[0x21, 0], [0xff, 0], [0x41, 0], [0x41, 4], [0x41, 7], [0x41, 0], [0x40, 0], [0xff, 0]],
    pulse: [[0x88, 0x00], [0xff, 0]],
    filter: [[0x90, 0xf1], [0x00, 0x40], [0xff, 0]],
    speed: [],
    // 0 A, 1 R, 2 B, 3 C, 4 silence
    patterns: [
      pattern([[0, C4, 1], [4, C4 + 4, 1]], 8), pattern([], 1), pattern([[0, C4 + 7, 1]], 8), pattern([[0, C4 - 24, 2], [6, 0xbe]], 8), pattern([], 8),
    ],
    subtunes: [[[0, 1, 2], [3, 3], [4]]],
    restarts: [1, 0, 0],
  };
  if (long) {
    // 5 filler, 6 the effect (command 6 sets sustain and release).
    song.patterns.push(pattern([[0, C4, 1], [32, C4 + 4, 1]], LONG_ROWS), pattern([[0, C4 + 7, 1, 6, 0x85]], LONG_ROWS));
    song.subtunes = [[[...repeat(LONG_REPEATS, 5), 6], [3, 3], [4]]];
    song.restarts = [0, 0, 0];
  }
  return song;
};

const goattracker = {
  spec: gtSpec,
  bytes: (song) => sng(song),
  skip: () => skipUnless("GT2RELOC", fs.existsSync(toolPath("GT2RELOC")), `gt2reloc not found at ${toolPath("GT2RELOC")}`),
  load: (bytes) => goatTrackerAdapter.load(bytes, { env: { ...process.env, GT2RELOC: toolPath("GT2RELOC") } }),
  defects: {
    gateOff: (s) => { s.wave[5][0] = 0x40; },
    adsr: (s) => { s.instruments[0].fields[1] = 0xb5; },
    pulseLow: (s) => { s.pulse[0][1] = 0x01; },
    pulseHigh: (s) => { s.pulse[0][1] = 0x80; },
    waveStep: (s) => { s.wave.splice(3, 1); },
    filterRouting: (s) => { s.filter[0][1] = 0xf3; },
    loop: (s) => { s.restarts[0] = 2; },
    unused: (s) => { s.instruments.pop(); },
    duplicate: (s) => { s.patterns.push(structuredClone(s.patterns[3])); s.subtunes[0][1] = [3, s.patterns.length - 1]; },
    late: (s) => { s.patterns[6][0][3] = 0x8c; },
  },
  elements: {
    gateOff: "wave table 2", adsr: "instrument 1", pulseLow: "pulse table 0", pulseHigh: "pulse table 0", waveStep: "wave table 2",
    filterRouting: "filter table 0", loop: "order list 1.1", unused: "instrument 3", duplicate: "pattern 3", late: "pattern 6",
  },
};

// ---- SID-Wizard --------------------------------------------------------------------------------------------------

/** An instrument from its three tables; each table ends with $FF. */
function swmInstrument({ name, ad, sr, wave, pulse = [], filter = [] }) {
  const wf = [...wave.flat(), 0xff], pw = [...pulse.flat(), 0xff], ft = [...filter.flat(), 0xff];
  const data = [0x1a, 0x0f, 0x00, ad, sr, 0, 0, 0, 1, 0, 16 + wf.length, 16 + wf.length + pw.length, 0, 0, 0, 0x09, ...wf, ...pw, ...ft];
  return { data, name: name.padEnd(8, " ") };
}

/** `notes`: { row: [note, instrument, effect] }. The rows are stored without zero packing. */
function swmPattern(rows, notes) {
  const packed = [];
  for (let row = 0; row < rows; row++) {
    const [note = 0, ins, fx] = notes[row] ?? [];
    if (ins === undefined) packed.push(note);
    else if (fx === undefined) packed.push(note | 0x80, ins);
    else packed.push(note | 0x80, ins | 0x80, fx);
  }
  return { packed, unpacked: packed.length, rows };
}

const SWM_C4 = 0x31;
const swmSpec = (long) => {
  const song = {
    instruments: [
      { name: "LEAD", ad: 0x09, sr: 0xa5, wave: [[0x41, 0, 0], [0x41, 4, 0], [0x41, 7, 0], [0x41, 0, 0], [0x40, 0, 0]], pulse: [[0x88, 0x00, 0]], filter: [[0x9f, 0x40, 0x81]] },
      { name: "BASS", ad: 0x0a, sr: 0x89, wave: [[0x21, 0, 0]] },
      { name: "SPARE", ad: 0x33, sr: 0x89, wave: [[0x21, 0, 0]] },
    ],
    // 1 A, 2 R, 3 B, 4 C, 5 silence
    patterns: [
      swmPattern(8, { 0: [SWM_C4, 1], 4: [SWM_C4 + 4, 1] }), swmPattern(1, {}), swmPattern(8, { 0: [SWM_C4 + 7, 1] }),
      swmPattern(8, { 0: [SWM_C4 - 24, 2], 6: [0x7e] }), swmPattern(8, {}),
    ],
    seqs: [[1, 2, 3, 0xff, 1], [4, 4, 0xff, 0], [5, 0xff, 0]],
  };
  if (long) {
    // 6 filler, 7 the effect (small effect $5x sets the sustain level).
    song.patterns.push(swmPattern(LONG_ROWS, { 0: [SWM_C4, 1], 32: [SWM_C4 + 4, 1] }), swmPattern(LONG_ROWS, { 0: [SWM_C4 + 7, 1, 0x53] }));
    song.seqs[0] = [...repeat(LONG_REPEATS, 6), 7, 0xff, 0];
  }
  return song;
};

const sidWizardDir = () => toolPath("SIDSOURCE_SIDWIZARD_DIR");
const has64tass = () => { try { execFileSync("64tass", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };

const sidwizard = {
  spec: swmSpec,
  bytes: (s) => buildSwm({ seqs: s.seqs, patterns: s.patterns, instruments: s.instruments.map(swmInstrument) }),
  skip: () => skipUnless("SIDSOURCE_SIDWIZARD_DIR", fs.existsSync(path.join(sidWizardDir(), "native/sources/exporter.asm")) && has64tass(), "no SID-Wizard sources with exporter.asm, or 64tass is not installed"),
  load: (bytes) => sidWizardAdapter.load(bytes, { env: { PATH: process.env.PATH, SIDSOURCE_SIDWIZARD_DIR: sidWizardDir() } }),
  defects: {
    gateOff: (s) => { s.instruments[0].wave[3][0] = 0x40; },
    adsr: (s) => { s.instruments[0].sr = 0xb5; },
    pulseLow: (s) => { s.instruments[0].pulse[0][1] = 0x01; },
    pulseHigh: (s) => { s.instruments[0].pulse[0][1] = 0x80; },
    waveStep: (s) => { s.instruments[0].wave.splice(1, 1); },
    filterRouting: (s) => { s.instruments[0].filter[0][2] = 0x83; },
    loop: (s) => { s.seqs[0][4] = 2; },
    unused: (s) => { s.instruments.pop(); },
    duplicate: (s) => { s.patterns.push(structuredClone(s.patterns[3])); s.seqs[1][1] = s.patterns.length; },
    late: (s) => { s.patterns[6].packed[2] = 0x5c; },
  },
  elements: {
    gateOff: "instrument 1", adsr: "instrument 1", pulseLow: "instrument 1", pulseHigh: "instrument 1", waveStep: "instrument 1",
    filterRouting: "instrument 1", loop: "order list 1.1", unused: "instrument 3", duplicate: "pattern 4", late: "pattern 7",
  },
};

// ---- CheeseCutter ------------------------------------------------------------------------------------------------

/** Notes as { row: [note, instrument, command] } in a sequence of `rows` rows. */
const ctRows = (rows, notes) => Array.from({ length: rows }, (_, row) => {
  const [note = 0, inst, cmd] = notes[row] ?? [];
  return { note, inst, cmd };
});

const CT_C4 = 36;
const ctSpec = (long) => {
  const song = {
    // AD, SR, restart type, restart wave, filter, pulse, restart SR, wave pointer
    instruments: { 0: [0x0a, 0x89, 0x00, 0x21, 0, 0, 0, 1], 1: [0x09, 0xa5, 0x80, 0x09, 1, 1, 0, 3], 2: [0x33, 0x89, 0x00, 0x21, 0, 0, 0, 1] },
    wave: [[0, 0x21], [0x7e, 0], [0, 0x41], [4, 0x41], [7, 0x41], [0, 0x41], [0, 0x40], [0x7e, 0]],
    // One step that adds nothing: pulse width $800.
    pulse: [[0x01, 0x00, 0x08, 0x7f]],
    filter: [[0x90, 0xf1, 0x08, 0x7f]],
    // 1 A, 2 R, 3 B, 4 C
    sequences: {
      1: ctRows(8, { 0: [CT_C4, 1], 4: [CT_C4 + 4, 1] }), 2: ctRows(1, {}), 3: ctRows(8, { 0: [CT_C4 + 7, 1] }),
      4: ctRows(8, { 0: [CT_C4 - 24, 0], 6: [1] }),
    },
    orders: [{ entries: [1, 2, 3], loop: 1 }, { entries: [4, 4], loop: 0 }, { entries: [0], loop: 0 }],
  };
  if (long) {
    // 5 filler, 6 the effect (command $Cx sets the sustain level).
    song.sequences[5] = ctRows(LONG_ROWS, { 0: [CT_C4, 1], 32: [CT_C4 + 4, 1] });
    song.sequences[6] = ctRows(LONG_ROWS, { 0: [CT_C4 + 7, 1, 0xc3] });
    song.orders[0] = { entries: [...repeat(LONG_REPEATS, 5), 6], loop: 0 };
  }
  return song;
};

/** The player code and its tables below the song data, from the pinned sources; absent without them. */
let ctPlayer;
const player = () => (ctPlayer ??= { bytes: buildCtPlayer() }).bytes;
const CT_LOAD = 0x0e00, CT_SONG_DATA = 0x2000;

function ctBytes(s, withPlayer) {
  const inflated = ctInflated({
    sequences: Object.fromEntries(Object.entries(s.sequences).map(([n, rows]) => [n, rowsToSequence(rows)])),
    orders: s.orders.map((o) => orderList(o.entries.map((n) => [0, n]), o.loop)),
    instruments: s.instruments, wave: s.wave, pulse: s.pulse, filter: s.filter,
  });
  if (withPlayer) inflated.set(player().subarray(2, 2 + CT_SONG_DATA - CT_LOAD), CT_LOAD);
  return ctFile(inflated);
}

const cheesecutter = {
  spec: ctSpec,
  bytes: ctBytes,
  skip: () => skipUnless("SIDSOURCE_CHEESECUTTER_DIR", Boolean(player()), "the CheeseCutter sources or a C compiler are not available"),
  load: (bytes) => loadCheeseCutter(bytes),
  defects: {
    gateOff: (s) => { s.wave[5][1] = 0x40; },
    adsr: (s) => { s.instruments[1][1] = 0xb5; },
    pulseLow: (s) => { s.pulse[0][1] = 0x01; },
    pulseHigh: (s) => { s.pulse[0][2] = 0x88; },
    waveStep: (s) => { s.wave.splice(3, 1); },
    filterRouting: (s) => { s.filter[0][1] = 0xf3; },
    loop: (s) => { s.orders[0].loop = 2; },
    unused: (s) => { delete s.instruments[2]; },
    duplicate: (s) => { s.sequences[7] = structuredClone(s.sequences[4]); s.orders[1].entries[1] = 7; },
    late: (s) => { s.sequences[6][0].cmd = 0xcc; },
  },
  elements: {
    gateOff: "wave program 3", adsr: "instrument 1", pulseLow: "pulse program 1", pulseHigh: "pulse program 1", waveStep: "wave program 3",
    filterRouting: "filter program 1", loop: "order list 1.1", unused: "instrument 2", duplicate: "pattern 4", late: "pattern 6",
  },
};

// ---- SID Factory II ----------------------------------------------------------------------------------------------

/** `notes`: { row: [instrument, note, command] }; other rows hold the gate ($7E). */
const sfRows = (rows, notes, rest = 0x7e) => Array.from({ length: rows }, (_, row) => {
  const [ins = null, note = rest, cmd = null] = notes[row] ?? [];
  return [ins, note, cmd];
});

const SF_C4 = 0x30;
const sf2Spec = (long) => {
  const song = {
    // AD, SR, flags, filter row, pulse row, wave row
    instruments: { 0: [0x0a, 0x89, 0x80, 0, 0, 0], 1: [0x09, 0xa5, 0xc0, 1, 2, 2], 2: [0x33, 0x89, 0x80, 0, 0, 0] },
    wave: [[0x21, 0], [0x7f, 0], [0x41, 0], [0x41, 4], [0x41, 7], [0x41, 0], [0x40, 0], [0x7f, 6]],
    pulse: { 0: [0x7f, 0, 0], 2: [0x88, 0x00, 0x01], 3: [0x7f, 0, 3] },
    filter: { 1: [0x90, 0x40, 0xf1], 2: [0x7f, 0, 2] },
    cmds: {},
    // 1 A, 2 R, 3 B, 4 C
    sequences: {
      1: sfRows(8, { 0: [1, SF_C4], 4: [1, SF_C4 + 4] }), 2: sfRows(1, {}), 3: sfRows(8, { 0: [1, SF_C4 + 7] }),
      4: sfRows(8, { 0: [0, SF_C4 - 24], 6: [null, 0] }),
    },
    orders: [[1, 2, 3], [4, 4], [0]],
    loops: [1, 0, 0],
  };
  if (long) {
    // 5 filler, 6 the effect (command 0 of the table).
    song.sequences[5] = sfRows(LONG_ROWS, { 0: [1, SF_C4], 32: [1, SF_C4 + 4] });
    song.sequences[6] = sfRows(LONG_ROWS, { 0: [1, SF_C4 + 7, 0] });
    song.cmds = { 0: [0x08, 0x09, 0x35] };
    song.orders[0] = [...repeat(LONG_REPEATS, 5), 6];
    song.loops = [0, 0, 0];
  }
  return song;
};

const SF2_DRIVER = "sf2driver11_00.prg";
const sf2Driver = () => path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers", SF2_DRIVER);
/** The code of driver 11.00; its data tables follow it at the addresses of the fixture layout. */
const DRIVER_CODE = { start: 0x1000, length: 1739, fileLoad: 0x0d7e };

function sf2Bytes(s, withPlayer) {
  const file = sf2File({
    tracks: s.orders.map((order) => order.map((n) => [0, n])),
    loop: s.loops,
    sequences: Object.fromEntries(Object.entries(s.sequences).map(([n, rows]) => [n, seqBytes(rows)])),
    instruments: s.instruments,
    wave: Object.fromEntries(s.wave.entries()),
    pulse: s.pulse, filter: s.filter, cmds: s.cmds,
  });
  if (withPlayer) {
    const driver = fs.readFileSync(sf2Driver());
    const from = 2 + DRIVER_CODE.start - DRIVER_CODE.fileLoad;
    file.set(driver.subarray(from, from + DRIVER_CODE.length), from);
  }
  return file;
}

const sf2 = {
  spec: sf2Spec,
  bytes: sf2Bytes,
  skip: () => skipUnless("SIDSOURCE_SF2_DIR", fs.existsSync(sf2Driver()), "the SID Factory II drivers are not available"),
  load: (bytes) => loadSf2(bytes),
  defects: {
    gateOff: (s) => { s.wave[5][0] = 0x40; },
    adsr: (s) => { s.instruments[1][1] = 0xb5; },
    pulseLow: (s) => { s.pulse[2][1] = 0x01; },
    pulseHigh: (s) => { s.pulse[2][1] = 0x80; },
    waveStep: (s) => { s.wave.splice(3, 1); s.wave[6] = [0x7f, 5]; },
    filterRouting: (s) => { s.filter[1][2] = 0xf3; },
    loop: (s) => { s.loops[0] = 2; },
    unused: (s) => { delete s.instruments[2]; },
    duplicate: (s) => { s.sequences[7] = structuredClone(s.sequences[4]); s.orders[1][1] = 7; },
    late: (s) => { s.cmds[0][2] = 0xc5; },
  },
  elements: {
    gateOff: "wave program 2", adsr: "instrument 1", pulseLow: "pulse program 2", pulseHigh: "pulse program 2", waveStep: "wave program 2",
    filterRouting: "filter program 0", loop: "order list 1.1", unused: "instrument 2", duplicate: "pattern 4", late: "command 0",
  },
};

export const FORMATS = { goattracker, sidwizard, cheesecutter, sf2 };
