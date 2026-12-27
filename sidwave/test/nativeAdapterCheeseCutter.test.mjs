// The native adapter of CheeseCutter: original songs, saved with the players of the pinned upstream sources.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseSidwave } from "../src/sidwave.js";
import { exportCheeseCutter } from "../src/interchange/cheesecutterExport.ts";
import { parseCheeseCutter, writeCheeseCutter } from "../src/interchange/cheesecutter.ts";
import { cheeseCutterAdapter, loadCheeseCutter } from "../src/verify/native/adapters/cheesecutter.ts";
import { buildCtPlayer } from "./helpers/ctPlayerBuild.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { ctFile, ctInflated, orderList } from "./helpers/ctFixtures.mjs";
import { NOTES, assertBar, assertRepeatable, midiOf, score } from "./helpers/nativeAdapterSongs.mjs";

const player = buildCtPlayer();
const noMono = skipUnless("SIDWAVE_CHEESECUTTER_DIR", Boolean(player), "the CheeseCutter sources or a C compiler are not available");
const STEREO = path.join(toolPath("SIDWAVE_CHEESECUTTER_STEREO_DIR"), "tunes/test.ct");
const noStereo = skipUnless("SIDWAVE_CHEESECUTTER_STEREO_DIR", fs.existsSync(STEREO), "the stereo CheeseCutter sources are not available");

const song = (driver, chips = 1) => exportCheeseCutter(parseSidwave(score(chips)), { driver }).bytes;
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
