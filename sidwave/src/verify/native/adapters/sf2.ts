// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Native adapter of SID Factory II (V51, V52): the driver stored in a .sf2 file plays the songs of that file.
 *
 * A subtune is prepared as the editor selects and plays a song: the order list pointers of the driver point at the
 * lists of that song (`SelectSong` in `utilities/editor_utils.cpp`) and init is called with the song number in A
 * (`GetSongLengthInMilliseconds` in `driver/driver_utils.cpp`). The editor calls update once per video frame
 * (`execution/executionhandler.cpp`).
 *
 * Restart window: in the drivers 11 and 14 bit 7 of the instrument's flags, its third byte, enables the hard restart
 * (the editor's driver notes). The drivers 12, 13, 15 and 16 restart every instrument (their code; for 15 and 16 also
 * the notes). No window is derived for any other driver.
 */

import { createHash } from "node:crypto";
import type { RestartWindow } from "../types.js";
import type { NativeAdapter, NativeFailure, NativeProject, NativeSubtune } from "./adapter.js";
import { SF2_CODE_TOP, SF2_DRIVERS, SF2_INIT, SF2_UPDATE, type Sf2Pin } from "./driverHashes.js";
import { restartWindowByEnvelope } from "./restartWindow.js";
import { readSf2File, type Sf2File } from "./sf2File.js";

/** `EMULATION_CYCLES_PER_FRAME` in `environmentdefines.h`. */
const FRAME_CYCLES = { PAL: 19_656, NTSC: 17_095 };
/** The drivers have no source in the SID Factory II repository; these two values are read from their code.
 * The first update only resets (init clears the flag it tests). The reset leaves the tempo counter and the event
 * trigger at 2, so the first row is read on update 2 and its note starts two updates later, on update 5, at every tempo.
 */
const STARTUP_CALLS = 4;
/** The trigger values 2 and 1 hold the gate off before a note. */
const RESTART_CALLS = 2;
const FLAGGED_RESTART = [11, 14];
const ALWAYS_RESTART = [12, 13, 15, 16];

function restartWindowOf(file: Sf2File): RestartWindow {
  const major = Number(file.version.split(".")[0]);
  if (ALWAYS_RESTART.includes(major)) return () => RESTART_CALLS;
  const table = file.instruments;
  if (!FLAGGED_RESTART.includes(major) || !table || table.columns < 3) return () => 0;
  const at = (row: number, column: number) => file.image[(table.address + (table.columnMajor ? column * table.rows + row : row * table.columns + column)) & 0xffff]!;
  return restartWindowByEnvelope(Array.from({ length: table.rows }, (_, row) => ({ ad: at(row, 0), sr: at(row, 1), calls: at(row, 2) & 0x80 ? RESTART_CALLS : 0 })));
}

function findDriver(file: Sf2File): Sf2Pin | undefined {
  if (file.codeTop !== SF2_CODE_TOP || file.init !== SF2_INIT || file.update !== SF2_UPDATE) return undefined;
  return SF2_DRIVERS.find((pin) => {
    if (pin.tracks !== file.tracks || pin.orderPointersLow !== file.orderPointersLow || pin.orderPointersHigh !== file.orderPointersHigh) return false;
    const code = file.image.slice(SF2_CODE_TOP, SF2_CODE_TOP + pin.length);
    for (const offset of pin.patched) code[offset] = 0;
    return createHash("sha256").update(code).digest("hex") === pin.sha256;
  });
}

function subtune(file: Sf2File, song: number): NativeSubtune {
  const image = file.image.slice();
  // The file keeps the pointers of the song that was selected when it was saved.
  if (file.songs > 1) {
    for (let track = 0; track < file.tracks; track++) {
      const at = file.orderList1 + (song * file.tracks + track) * file.orderListSize;
      image[file.orderPointersLow + track] = at & 255;
      image[file.orderPointersHigh + track] = at >> 8;
    }
  }
  const clock = file.hardware?.ntsc ? "NTSC" : "PAL";
  const chips = Math.ceil(file.tracks / 3);
  return {
    image: {
      memory: [{ address: 0, data: image }],
      initAddress: file.init,
      playAddress: file.update,
      a: song,
      clock,
      cyclesPerCall: FRAME_CYCLES[clock],
      sidAddresses: Array.from({ length: chips }, (_, chip) => 0xd400 + chip * 0x20),
      sidModels: Array.from({ length: chips }, () => file.hardware?.model ?? "8580"),
      bankRegister: 0x35,
    },
    startupCalls: STARTUP_CALLS,
    restartWindow: restartWindowOf(file),
  };
}

/** The synchronous form of `sf2Adapter.load`. */
export function loadSf2(project: Uint8Array): NativeProject | NativeFailure {
  const file = readSf2File(project);
  if (typeof file === "string") return { reason: "no-adapter", message: file };
  const driver = findDriver(file);
  if (!driver) return { reason: "player-unverified", message: `the driver in the song file (${file.name} ${file.version}) is not a pinned SID Factory II driver` };
  return {
    player: { name: "SID Factory II driver", version: file.version, sha256: driver.sha256, options: { tracks: file.tracks, address: file.codeTop } },
    subtunes: Array.from({ length: file.songs }, (_, song) => subtune(file, song)),
    // The editor takes both values from its own configuration when a file has none; its defaults are these.
    assumptions: file.hardware ? [] : [
      { field: "clock", value: "PAL", reason: "the file has no hardware preferences; default of the editor" },
      { field: "sidModel", value: "8580", reason: "the file has no hardware preferences; default of the editor" },
    ],
  };
}

export const sf2Adapter: NativeAdapter = {
  format: "sf2",
  async load(project, options) {
    if (options.signal?.aborted) return { reason: "timeout", message: "aborted" };
    return loadSf2(project);
  },
};
