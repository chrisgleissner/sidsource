// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Native adapter of CheeseCutter (V51, V52): the player stored in a .ct file plays the song of that file.
 *
 * The image is the memory image of the file, prepared as the editor prepares it before it plays a subtune: the order
 * lists of the subtune are copied into the three (stereo: six) track buffers (`Subtunes.activate`, `src/ct/base.d`),
 * the song table entry 0 points at them and holds the speed, and the editor flag is set so that init reads that entry
 * (`subinit` in `src/c64/player_v4.acme`). The one variable that init does not set, the transposition read by the track
 * reader (`shtrans2`), gets the value of the assembled player, 0.
 *
 * Restart window: bit 7 of the instrument's restart type (`INS_HR`) makes the player write the hard restart envelope
 * while the gate is off before a note (`syncnottied`); without it only the gate is released, and there is no window.
 */

import { createHash } from "node:crypto";
import type { NativeAdapter, NativeFailure, NativeProject, NativeSubtune } from "./adapter.js";
import { readCtFile, type CtFile } from "./cheesecutterFile.js";
import { CHEESECUTTER_PLAYERS } from "./driverHashes.js";
import { restartWindowByEnvelope } from "./restartWindow.js";

const INIT = 0x1000;
/** `jmp subplay`: the call at the start of a video frame. */
export const CHEESECUTTER_FRAME_CALL = 0x1003;
/** `jmp submplay`: the further calls of a frame at a multiplier above 1. */
const EXTRA_CALL = 0x1006;
/** Free memory below the screen for the routine that alternates the two calls. */
const STUB = 0x0420;
/** `EMULATION_CYCLES_PER_FRAME`: 312 lines of 63 cycles (PAL), 263 lines of 65 cycles (NTSC). */
const FRAME_CYCLES = { PAL: 19_656, NTSC: 17_095 };
/** The instrument table of the player: 48 instruments, stored by column (`INSNO`, `INS_AD`, `INS_SR`, `INS_HR`). */
const INSTRUMENTS = 48;
/** Byte offsets of the 16-bit entries of the pointer table at $0FA0 (`enum Offsets`, `src/ct/base.d`). */
const POINTER = { songTable: 3, instruments: 18, track1: 19, track4: 34 };

const pointer = (image: Uint8Array, index: number): number => image[0x0fa0 + index * 2]! | (image[0x0fa1 + index * 2]! << 8);

function findPlayer(file: CtFile) {
  return CHEESECUTTER_PLAYERS.find((player) => {
    if ((player.voices === 6) !== file.version > 128) return false;
    const hash = createHash("sha256");
    for (const [from, to] of player.hashed) hash.update(file.image.subarray(from, to));
    return hash.digest("hex") === player.sha256;
  });
}

function subtune(file: CtFile, player: (typeof CHEESECUTTER_PLAYERS)[number], index: number): NativeSubtune {
  const image = file.image.slice();
  const chips = player.voices / 3;
  const table = pointer(image, POINTER.songTable);
  // A stereo subtune takes two slots of the file: voices 1 to 3 and voices 4 to 6.
  const first = index * chips;
  for (let chip = 0; chip < chips; chip++) {
    for (let voice = 0; voice < 3; voice++) {
      const at = pointer(image, (chip ? POINTER.track4 : POINTER.track1) + voice);
      image.set(file.orderList(first + chip, voice), at);
      image[table + chip * 8 + voice * 2] = at & 255;
      image[table + chip * 8 + voice * 2 + 1] = at >> 8;
    }
  }
  // Entry 0 of the song table: the speed, then the mask of the audible voices.
  image[table + 6] = file.speed(first);
  image[table + 7] = 7;
  image[player.voiceFlags + player.voices] = 1; // editor flag
  image.fill(0, ...player.transposeShadow);
  const clock = file.ntsc ? "NTSC" : "PAL";
  let playAddress = CHEESECUTTER_FRAME_CALL;
  if (file.multiplier > 1) {
    // lda count / bne extra / lda #multiplier-1 / sta count / jmp frame / extra: dec count / jmp extra call
    const count = STUB + 19;
    image.set([0xad, count & 255, count >> 8, 0xd0, 0x08, 0xa9, file.multiplier - 1, 0x8d, count & 255, count >> 8, 0x4c, CHEESECUTTER_FRAME_CALL & 255, CHEESECUTTER_FRAME_CALL >> 8,
      0xce, count & 255, count >> 8, 0x4c, EXTRA_CALL & 255, EXTRA_CALL >> 8, 0], STUB);
    playAddress = STUB;
  }
  // The player needs two video frames to reset and fetch, and two more for the gate-off before the first note
  // (`subplay`, `updtrack`, `updseq`, `syncnottied` in player_v4.acme): the gate rises in frame 4, whatever the speed.
  // A frame has `multiplier` calls. A hard restart lasts those two frames of gate-off, capped by V21.
  const window = Math.min(3, 2 * file.multiplier);
  const at = pointer(image, POINTER.instruments);
  const column = (instrument: number, n: number) => image[at + n * INSTRUMENTS + instrument]!;
  // A gate-on is identified by its envelope; of several instruments with that envelope the shortest window applies.
  const windows = Array.from({ length: INSTRUMENTS }, (_, i) => ({ ad: column(i, 0), sr: column(i, 1), calls: column(i, 2) & 0x80 ? window : 0 }));
  return {
    image: {
      memory: [{ address: 0, data: image }],
      initAddress: INIT,
      playAddress,
      a: 0,
      clock,
      cyclesPerCall: Math.floor(FRAME_CYCLES[clock] / file.multiplier),
      sidAddresses: chips === 2 ? [0xd400, 0xd420] : [0xd400],
      sidModels: file.sidModels,
      bankRegister: 0x35,
    },
    startupCalls: 4 * file.multiplier,
    restartWindow: restartWindowByEnvelope(windows),
  };
}

/** The synchronous form of `cheeseCutterAdapter.load`. */
export function loadCheeseCutter(project: Uint8Array): NativeProject | NativeFailure {
  const file = readCtFile(project);
  if (typeof file === "string") return { reason: "no-adapter", message: file };
  const player = findPlayer(file);
  if (!player) return { reason: "player-unverified", message: "the player in the song file is not a pinned CheeseCutter player" };
  const songs = Math.max(1, Math.ceil(file.usedSlots / (player.voices / 3)));
  const version = String.fromCharCode(...file.image.subarray(0x0fee, 0x0ff5)).replace(/\0.*$/s, "");
  return {
    player: { name: "CheeseCutter player", version, sha256: player.sha256, options: { voices: player.voices, multiplier: file.multiplier, address: INIT } },
    subtunes: Array.from({ length: songs }, (_, index) => subtune(file, player, index)),
    assumptions: [],
  };
}

export const cheeseCutterAdapter: NativeAdapter = {
  format: "cheesecutter",
  async load(project, options) {
    if (options.signal?.aborted) return { reason: "timeout", message: "aborted" };
    return loadCheeseCutter(project);
  },
};

