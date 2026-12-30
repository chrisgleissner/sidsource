// The native adapter of CheeseCutter: original songs, saved with the players of the pinned upstream sources.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { assemblyToPrg } from "6502-toolkit/assembler";
import { parseSidSource } from "../src/sidsource.js";
import { exportCheeseCutter } from "../src/interchange/cheesecutterExport.ts";
import { parseCheeseCutter, writeCheeseCutter } from "../src/interchange/cheesecutter.ts";
import { cheeseCutterAdapter, loadCheeseCutter } from "../src/verify/native/adapters/cheesecutter.ts";
import { CHEESECUTTER_PLAYERS } from "../src/verify/native/adapters/driverHashes.ts";
import { captureExecution, callWrites } from "../src/verify/native/execution.ts";
import { buildCtPlayer } from "./helpers/ctPlayerBuild.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { A, ctFile, ctInflated, orderList } from "./helpers/ctFixtures.mjs";
import { NOTES, assertBar, assertRepeatable, midiOf, score } from "./helpers/nativeAdapterSongs.mjs";

const player = buildCtPlayer();
const noMono = skipUnless("SIDSOURCE_CHEESECUTTER_DIR", Boolean(player), "the CheeseCutter sources or a C compiler are not available");
const STEREO = path.join(toolPath("SIDSOURCE_CHEESECUTTER_STEREO_DIR"), "tunes/test.ct");
const noStereo = skipUnless("SIDSOURCE_CHEESECUTTER_STEREO_DIR", fs.existsSync(STEREO), "the stereo CheeseCutter sources are not available");

const song = (driver, chips = 1) => exportCheeseCutter(parseSidSource(score(chips)), { driver }).bytes;
const load = (bytes) => {
  const project = loadCheeseCutter(bytes);
  assert.equal(project.reason, undefined, project.message);
  return project;
};
const changed = (bytes, change) => {
  const parsed = parseCheeseCutter(bytes);
  change(parsed);
  return writeCheeseCutter(parsed);
};
const notes = (up = 0) => NOTES.map((voice) => voice.map((n) => midiOf(n) + up));

test("CheeseCutter adapter plays a project on the calls its player defines", { skip: noMono }, async () => {
  const bytes = song(player);
  const project = await cheeseCutterAdapter.load(bytes, { env: {} });
  assert.equal(project.subtunes.length, 1);
  assert.equal(project.subtunes[0].startupCalls, 4);
  assert.deepEqual(project.subtunes[0].image.sidAddresses, [0xd400]);
  assertBar(project.subtunes[0], notes());
  assertRepeatable(() => load(bytes));
});

test("CheeseCutter adapter calls the player as often per frame as the multiplier says", { skip: noMono }, () => {
  const bytes = changed(song(player), (parsed) => { parsed.multiplier = 2; });
  const [subtune] = load(bytes).subtunes;
  assert.deepEqual([subtune.startupCalls, subtune.image.cyclesPerCall], [8, 9828]);
  assertBar(subtune, notes());
  assertRepeatable(() => load(bytes));
});

test("CheeseCutter adapter prepares every subtune with its own order lists", { skip: noMono }, () => {
  // Subtune 2 holds the same lists with the voices exchanged.
  const bytes = changed(song(player), (parsed) => { parsed.orderLists[1] = [2, 0, 1].map((v) => parsed.orderLists[0][v].slice()); parsed.speeds[1] = parsed.speeds[0]; });
  const { subtunes } = load(bytes);
  assert.equal(subtunes.length, 2);
  assertBar(subtunes[0], notes());
  assertBar(subtunes[1], [2, 0, 1].map((v) => notes()[v]));
  assertRepeatable(() => load(bytes));
});

test("CheeseCutter adapter plays both SIDs of a stereo project", { skip: noStereo }, () => {
  const bytes = song(fs.readFileSync(STEREO), 2);
  const [subtune] = load(bytes).subtunes;
  assert.deepEqual(subtune.image.sidAddresses, [0xd400, 0xd420]);
  assertBar(subtune, [...notes(), ...notes(12)]);
  assertRepeatable(() => load(bytes));
});

test("CheeseCutter adapter refuses a changed player instruction and ignores saved player variables", { skip: noMono }, () => {
  const bytes = song(player);
  const flip = (address) => changed(bytes, (parsed) => { parsed.image[address] ^= 1; });
  // Code, a constant table behind the variables, and a pointer of the table the editor reads.
  for (const address of [0x1010, 0x1921, 0x192e, 0x0fa6]) assert.equal(loadCheeseCutter(flip(address)).reason, "player-unverified", address.toString(16));
  // The voice flags, the state byte, a track pointer and the transposition variable.
  for (const address of [0x1923, 0x1927, 0x1930, 0x1944]) assert.equal(load(flip(address)).subtunes.length, 1, address.toString(16));
});

test("CheeseCutter adapter reports damaged files and files without a pinned player", () => {
  const bytes = ctFile(ctInflated({ orders: [orderList([[0, 0]]), orderList([[0, 0]]), orderList([[0, 0]])] }));
  assert.equal(loadCheeseCutter(bytes).reason, "player-unverified");
  assert.equal(loadCheeseCutter(bytes.subarray(0, 100)).reason, "no-adapter");
  assert.equal(loadCheeseCutter(Buffer.from("not a song")).reason, "no-adapter");
});

test("the restart window of a CheeseCutter instrument follows its restart type", { skip: noMono }, () => {
  const bytes = changed(song(player), (parsed) => {
    const table = parsed.image[0x0fc4] | (parsed.image[0x0fc5] << 8);
    // Instruments 1 and 2: envelope, then a hard restart and a three-frame restart without one.
    for (const [n, [ad, sr, type]] of [[0x12, 0x34, 0x80], [0x56, 0x78, 0x00]].entries()) [ad, sr, type].forEach((v, column) => { parsed.image[table + column * 48 + n] = v; });
  });
  const [{ restartWindow }] = load(bytes).subtunes;
  const window = (attackDecay, sustainRelease) => restartWindow({ sid: 0, voice: 0, call: 8, attackDecay, sustainRelease }, 1);
  assert.deepEqual([window(0x12, 0x34), window(0x56, 0x78), window(0xfe, 0xdc)], [2, 0, 0]);
});

// The tests below need no CheeseCutter: a player of a few instructions is added to the pins for one test.
const STAND_IN = assemblyToPrg(`
* = $1000
  jmp init
  jmp frame
  jmp extra
init:
  rts
frame:
  lda #1
  sta $d418
  rts
extra:
  lda #2
  sta $d418
  rts
`).subarray(2);
const VOICE_FLAGS = 0x1900, TRANSPOSE = 0x1944;
const HASHED = [[0x0fa0, 0x0ff6], [0x1000, 0x1000 + STAND_IN.length]];

/** A song file with the stand-in player; `slots[n]` are the three order lists of slot n. */
function standIn({ slots, multiplier = 1, clock = 0, version, instruments = {} }) {
  const data = ctInflated({ subtunes: slots, multiplier, clock, instruments, speed: 7, ...(version ? { version } : {}) });
  data.set(STAND_IN, 0x1000);
  data[TRANSPOSE] = 5;
  return ctFile(data);
}

function withStandIn(voices, use) {
  const data = ctInflated({ orders: [orderList([]), orderList([]), orderList([])] });
  data.set(STAND_IN, 0x1000);
  const hash = createHash("sha256");
  for (const [from, to] of HASHED) hash.update(data.subarray(from, to));
  const pins = CHEESECUTTER_PLAYERS.length;
  CHEESECUTTER_PLAYERS.push({ voices, sha256: hash.digest("hex"), voiceFlags: VOICE_FLAGS, hashed: HASHED, transposeShadow: [TRANSPOSE, TRANSPOSE + 1] });
  try { return use(); } finally { CHEESECUTTER_PLAYERS.length = pins; }
}

/** Order lists that are different for every `n`. */
const slot = (n) => [0, 1, 2].map((voice) => orderList([[0, n * 3 + voice + 1]]));
const bytesAt = (subtune, address, length) => [...subtune.image.memory[0].data.subarray(address, address + length)];

test("stand-in player: every subtune is prepared with its order lists, its speed and the editor flag", () => {
  withStandIn(3, () => {
    const project = load(standIn({ slots: [slot(0), slot(1)] }));
    assert.equal(project.subtunes.length, 2);
    project.subtunes.forEach((subtune, i) => {
      [A.track1, A.track2, A.track3].forEach((at, voice) => assert.deepEqual(bytesAt(subtune, at, 1024), [...slot(i)[voice]], `subtune ${i}, voice ${voice}`));
      assert.deepEqual(bytesAt(subtune, A.songsets, 8), [A.track1, A.track2, A.track3].flatMap((at) => [at & 255, at >> 8]).concat(7, 7));
      assert.deepEqual([bytesAt(subtune, VOICE_FLAGS + 3, 1)[0], bytesAt(subtune, TRANSPOSE, 1)[0]], [1, 0]);
      const { initAddress, playAddress, clock, cyclesPerCall, sidAddresses, bankRegister } = subtune.image;
      assert.deepEqual([initAddress, playAddress, clock, cyclesPerCall, sidAddresses, bankRegister, subtune.startupCalls], [0x1000, 0x1003, "PAL", 19656, [0xd400], 0x35, 4]);
    });
  });
});

test("stand-in player: a multiplier calls the frame routine once per frame and the extra routine otherwise", () => {
  withStandIn(3, () => {
    const [subtune] = load(standIn({ slots: [slot(0)], multiplier: 3, clock: 1 })).subtunes;
    assert.deepEqual([subtune.image.clock, subtune.image.cyclesPerCall, subtune.startupCalls], ["NTSC", 5698, 12]);
    const run = captureExecution(subtune.image, { maxCalls: 12 });
    const values = Array.from({ length: 6 }, (_, call) => run.value[callWrites(run, call + 1).from]);
    assert.deepEqual(values, [1, 2, 2, 1, 2, 2]);
  });
});

test("stand-in player: a stereo subtune takes two slots and plays on two SIDs", () => {
  withStandIn(6, () => {
    const project = load(standIn({ slots: [slot(0), slot(1), slot(2), slot(3)], version: 129 }));
    assert.equal(project.subtunes.length, 2);
    project.subtunes.forEach((subtune, i) => {
      assert.deepEqual(subtune.image.sidAddresses, [0xd400, 0xd420]);
      [A.track1, A.track2, A.track3, A.track4, A.track5, A.track6].forEach((at, voice) =>
        assert.deepEqual(bytesAt(subtune, at, 1024), [...slot(2 * i + Math.floor(voice / 3))[voice % 3]], `subtune ${i}, voice ${voice}`));
    });
    // A mono file does not match a stereo player.
    assert.equal(loadCheeseCutter(standIn({ slots: [slot(0)] })).reason, "player-unverified");
  });
});

test("stand-in player: the restart window is two frames of calls for an instrument with a hard restart, at most 3", async () => {
  await withStandIn(3, () => {
    const windows = (multiplier) => {
      const bytes = standIn({ slots: [slot(0)], multiplier, instruments: { 1: [0x12, 0x34, 0x80], 2: [0x56, 0x78, 0x00] } });
      const [{ restartWindow }] = load(bytes).subtunes;
      return [[0x12, 0x34], [0x56, 0x78]].map(([attackDecay, sustainRelease]) => restartWindow({ sid: 0, voice: 0, call: 8, attackDecay, sustainRelease }, 1));
    };
    assert.deepEqual([windows(1), windows(3)], [[2, 0], [3, 0]]);
  });
  assert.equal((await cheeseCutterAdapter.load(Buffer.alloc(8), { env: {}, signal: AbortSignal.abort() })).reason, "timeout");
});
