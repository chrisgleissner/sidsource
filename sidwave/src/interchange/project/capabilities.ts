// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDWave Player Exception.
// What each target of a tracker project holds, as data. `sources` names where each group of values was read; no source is
// copied. Pitches are semitones above C-0, tempos are player calls for each row.

import type { Advance, Command, PlayerRules, Rate, StartedTable, TableKind } from "./model.js";

export interface TargetCapabilities {
  format: string;
  version: string;
  sids: number;
  subtunes: number;
  /** `rows` is the largest number of rows of one pattern. */
  patterns: { count: number; rows: number };
  orderList: { entries: number; transpose: [number, number]; repeat: number };
  instruments: number;
  pitches: [number, number];
  /** The tables a song can use. `scope` `instrument`: each instrument has its own, and `entries` is what one of them holds. */
  tables: Partial<Record<TableKind, { entries: number; scope: "song" | "instrument" }>>;
  commandsPerRow: number;
  commands: Command["kind"][];
  /** The tables that a row command can start or move. */
  commandTables: StartedTable[];
  /** `tempo`: calls for each row. */
  clocks: { callsPerFrame: [number, number]; tempo: [number, number]; advance: Advance; rules: PlayerRules };
  slide: { rates: Array<Rate["unit"]> };
  vibrato: { depths: Array<Rate["unit"]>; shape: string };
  sources: Record<"limits" | "tables" | "commands" | "clocks" | "slideAndVibrato", string>;
}

const every = (value: "frame" | "call"): Advance => ({ row: value, motion: value, wave: value, pulse: value, filter: value });

export const TARGET_CAPABILITIES: Record<string, TargetCapabilities> = {
  goattracker: {
    format: "goattracker", version: "2.77",
    sids: 2, subtunes: 32, patterns: { count: 208, rows: 128 }, orderList: { entries: 254, transpose: [-16, 14], repeat: 16 },
    instruments: 63, pitches: [0, 92],
    tables: { wave: { entries: 255, scope: "song" }, pulse: { entries: 255, scope: "song" }, filter: { entries: 255, scope: "song" }, speed: { entries: 255, scope: "song" } },
    commandsPerRow: 1,
    commands: ["slide", "portamento", "vibrato", "envelope", "waveform", "table", "filter", "volume", "tempo"],
    commandTables: ["wave", "pulse", "filter"],
    clocks: { callsPerFrame: [1, 16], tempo: [1, 127], advance: every("call"), rules: { commandCall: 0, instrumentWithoutNote: "vibrato" } },
    slide: { rates: ["register", "semitone"] },
    vibrato: { depths: ["register", "semitone"], shape: "upwards first, 2 to 129 calls each way, the first direction half as long, rounded up" },
    sources: {
      limits: "src/gcommon.h, and the order list bytes in src/gplay.c (sids 2: GTUltra)",
      tables: "src/gcommon.h (MAX_TABLELEN)",
      commands: "src/gplay.c",
      clocks: "src/gplay.c (sequencer, tempo, gate timer); readme.txt (-S)",
      slideAndVibrato: "src/gplay.c (speed table, vibtime)",
    },
  },
  sidwizard: {
    format: "sidwizard", version: "1.97",
    sids: 2, subtunes: 8, patterns: { count: 100, rows: 248 }, orderList: { entries: 126, transpose: [-16, 15], repeat: 1 },
    instruments: 36, pitches: [0, 94],
    // The three tables of an instrument share the 112 bytes after its 16 fixed bytes, three bytes a row. The tempo programs
    // hold 128 bytes; the model adds a jump entry to each.
    tables: { wave: { entries: 37, scope: "instrument" }, pulse: { entries: 37, scope: "instrument" }, filter: { entries: 37, scope: "instrument" }, chord: { entries: 256, scope: "song" }, tempo: { entries: 256, scope: "song" } },
    commandsPerRow: 2,
    commands: ["slide", "portamento", "vibrato", "envelope", "waveform", "table", "filter", "volume", "tempo", "delay", "detune", "chord", "pulse"],
    commandTables: ["wave", "pulse", "filter", "chord", "tempo"],
    clocks: { callsPerFrame: [1, 8], tempo: [1, 127], advance: { row: "frame", motion: "frame", wave: "call", pulse: "frame", filter: "frame" }, rules: { commandCall: 2, instrumentWithoutNote: "tables", gateLeadFrom: "next" } },
    slide: { rates: ["exponential"] },
    vibrato: { depths: ["exponential"], shape: "an even number of calls for each period, 2 to 30; the start and the direction follow the vibrato type of the instrument" },
    sources: {
      limits: "native/sources/SWM-spec.src (writer limits of the editor), include/player.asm (SEQ_FX)",
      tables: "native/sources/SWM-spec.src (maxinstsize, ChordTableLen, TempoTableLen)",
      commands: "native/sources/include/player.asm (SMALFX and BIGFX tables)",
      clocks: "native/sources/SWM-spec.src (frame speed), include/player.asm (multispeed, TICK_2)",
      slideAndVibrato: "native/sources/include/player.asm (SETVIBR, exponent table)",
    },
  },
  cheesecutter: {
    format: "cheesecutter", version: "2.10",
    sids: 2, subtunes: 32, patterns: { count: 128, rows: 64 }, orderList: { entries: 512, transpose: [-31, 31], repeat: 1 },
    instruments: 48, pitches: [3, 95],
    tables: { wave: { entries: 256, scope: "song" }, pulse: { entries: 64, scope: "song" }, filter: { entries: 64, scope: "song" }, chord: { entries: 128, scope: "song" }, command: { entries: 64, scope: "song" } },
    commandsPerRow: 1,
    commands: ["slide", "portamento", "vibrato", "envelope", "table", "volume", "tempo", "chord", "detune"],
    commandTables: ["pulse", "filter", "chord"],
    clocks: { callsPerFrame: [1, 15], tempo: [3, 16], advance: { row: "frame", motion: "call", wave: "call", pulse: "call", filter: "call" }, rules: { commandCall: 2, instrumentWithoutNote: "next-note" } },
    slide: { rates: ["register"] },
    vibrato: { depths: ["semitone", "register"], shape: "upwards first; semitone depth: 1 to 16 calls each way, the first direction half as long, the depth growing by 0 to 15 register units in each call; register depth in steps of 4: 1 to 255 calls each way, the first direction half as long, rounded up" },
    sources: {
      limits: "src/ct/base.d (MAX_SEQ_ROWS, MAX_SEQ_NUM, table sizes), src/c64/player_v4.acme (note and transposition bytes)",
      tables: "src/ct/base.d; command table positions of pulse and filter from src/c64/player_v4.acme",
      commands: "src/c64/player_v4.acme (command table and row commands)",
      clocks: "src/c64/player_v4.acme (speed counter, multispeed)",
      slideAndVibrato: "src/c64/player_v4.acme",
    },
  },
  sf2: {
    format: "sf2", version: "driver 11",
    sids: 4, subtunes: 16, patterns: { count: 128, rows: 1024 }, orderList: { entries: 254, transpose: [-32, 31], repeat: 1 },
    instruments: 32, pitches: [0, 110],
    tables: { wave: { entries: 256, scope: "song" }, pulse: { entries: 256, scope: "song" }, filter: { entries: 256, scope: "song" }, chord: { entries: 256, scope: "song" }, tempo: { entries: 256, scope: "song" }, command: { entries: 64, scope: "song" }, restart: { entries: 16, scope: "song" } },
    commandsPerRow: 1,
    commands: ["slide", "portamento", "vibrato", "envelope", "table", "chord", "volume", "tempo", "delay"],
    commandTables: ["wave", "pulse", "filter", "tempo"],
    clocks: { callsPerFrame: [1, 1], tempo: [2, 128], advance: every("frame"), rules: { commandCall: 1, instrumentWithoutNote: "next-note" } },
    slide: { rates: ["register"] },
    vibrato: { depths: ["semitone"], shape: "centred on the note, 2 to 256 calls each way, the first direction half as long (a half step when that is not whole)" },
    sources: {
      limits: "SIDFactoryII/drivers/sf2driver11_00.prg (header blocks), dist/documentation/notes_driver11.txt; 11.05 has 8 restart rows; songs: source/runtime/editor/utilities/editor_utils.h",
      tables: "header blocks of the driver",
      commands: "dist/documentation/notes_driver11.txt (pulse, tempo and volume commands from 11.02, delay from 11.04)",
      clocks: "register writes of a driver 11.00 song in a 6502 emulator",
      slideAndVibrato: "register writes of a driver 11.00 song in a 6502 emulator",
    },
  },
};
