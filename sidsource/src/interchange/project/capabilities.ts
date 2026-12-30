// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// What each target of a tracker project holds, as data. `sources` names where each group of values was read; no source is
// copied. Pitches are semitones above C-0, tempos are player calls for each row.

import type { Instrument, Advance, Command, Lasts, PlayerRules, Rate, StartedTable, TableKind } from "./model.js";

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
  /** `tempo`: calls for each row; `cycle`: the number of row lengths that a tempo command holds. */
  clocks: { callsPerFrame: [number, number]; tempo: [number, number]; cycle: number; advance: Advance; rules: PlayerRules };
  /** `pausesOnRow`: the call that reads a row runs no slide or vibrato. */
  slide: { rates: Array<Rate["unit"]>; pausesOnRow: boolean };
  /** How long a slide, a portamento and a vibrato of a row act. */
  lasts: Lasts;
  /** The row lengths that a tempo command of one voice holds. */
  voiceCycle: number;
  /** Whether the start tempo of each subtune is stored; without it only the default of the player starts a song. */
  startTempo: boolean;
  /** Bytes of one packed pattern, when the pattern is limited by bytes. */
  patternBytes?: number;
  /** `none`: the form in which the player holds an instrument without a vibrato, when it is not an empty one. */
  vibrato: { depths: Array<Rate["unit"]>; shape: string; none?: Instrument["vibrato"] };
  /** How the player runs a wave table step and a pulse or filter step, and what an instrument can hold. */
  wave: {
    /** `wait`: a step without a waveform waits before it acts; `hold`: it acts and then holds. */
    delay: "wait" | "hold";
    /** The lowest waveform byte that a step can write. */
    minControl: number;
    /** A jump cannot land on a step without a waveform. */
    jumpNeedsControl: boolean;
    chords: boolean;
    detune: boolean;
    commands: boolean;
    speed: boolean;
    transpose: boolean;
  };
  sweep: {
    /** Calls without change that follow every sweep. */
    idle: number;
    /** Calls that a jump to a sweep step costs. */
    jumpCalls: number;
    /** The unit of the cutoff change of a filter sweep, in 1/16 of a step of $D416. */
    filterUnit: number;
    track: boolean;
    /** A player that skips the pulse table in the call of each row that reads the next one, the gate lead before it. */
    pausesPulse: boolean;
    /**
     * A player that writes the upper four bits of a pulse width again as the lowest four, when every value of the pulse
     * table ends in four zero bits.
     */
    coarsePulse: boolean;
  };
  restart: {
    /** Calls before a note, at least and at most. */
    lead: [number, number];
    /** Who names the envelope of the restart: the player for every instrument, or each instrument. */
    envelope: "player" | "instrument";
    playerEnvelope: readonly [number, number, number, number];
    alwaysGateOff: boolean;
    control: boolean;
  };
  /** Parts that an instrument can advance in every call although the player advances them once a frame. */
  instrumentAdvance: Array<"pulse" | "filter">;
  /** Whether a note routes its voice to the filter, and the volume is written, one call before the voice registers. */
  earlyGlobals: boolean;
  /** A released or restored gate of a row takes effect the gate lead before the row. */
  releaseAtLead: boolean;
  /** Whether a file stores the calls in a video frame. */
  storesCallRate: boolean;
  /** The number of the first pattern of a song. */
  firstPattern: number;
  /** The instrument that a voice has at the start of a song; 0: none. */
  firstInstrument: number;
  /** The commands that an order entry holds. */
  orderCommands: Command["kind"][];
  /** How a voice stops at the end of its order list without stopping the others. */
  voiceEnd: boolean;
  /** `joined`: one field of so many characters holds "author:title". */
  texts: { fields: { title: number; author: number; copyright: number }; joined?: number };
  nameLength: number;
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
    clocks: { callsPerFrame: [1, 16], tempo: [3, 127], cycle: 2, advance: every("call"), rules: { commandCall: 0, instrumentWithoutNote: "vibrato" } },
    slide: { rates: ["register", "semitone"], pausesOnRow: true }, lasts: "row", voiceCycle: 1, startTempo: false,
    vibrato: { depths: ["register", "semitone"], shape: "upwards first, 2 to 129 calls each way, the first direction half as long, rounded up" },
    wave: { delay: "wait", minControl: 0, jumpNeedsControl: false, chords: false, detune: false, commands: true, speed: false, transpose: false },
    sweep: { idle: 0, jumpCalls: 0, filterUnit: 16, track: false, pausesPulse: true, coarsePulse: true },
    restart: { lead: [1, 63], envelope: "player", playerEnvelope: [0, 15, 0, 0], alwaysGateOff: false, control: false },
    instrumentAdvance: [], earlyGlobals: false, releaseAtLead: true, storesCallRate: false, firstPattern: 0, firstInstrument: 1, orderCommands: [], voiceEnd: false,
    texts: { fields: { title: 31, author: 31, copyright: 31 } }, nameLength: 15,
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
    clocks: { callsPerFrame: [1, 8], tempo: [3, 127], cycle: 32, advance: { row: "frame", motion: "frame", wave: "call", pulse: "frame", filter: "frame" }, rules: { commandCall: 2, instrumentWithoutNote: "tables", gateLeadFrom: "next" } },
    slide: { rates: ["exponential"], pausesOnRow: false }, lasts: "note", voiceCycle: 32, startTempo: true, patternBytes: 254,
    vibrato: { depths: ["exponential"], shape: "an even number of calls for each period, 2 to 30; the start and the direction follow the vibrato type of the instrument",
      none: { shape: { depth: { unit: "exponential", index: 0 }, callsPerDirection: 0, firstCalls: 0, firstDirection: "down" }, delay: 0 } },
    wave: { delay: "hold", minControl: 0x10, jumpNeedsControl: true, chords: true, detune: true, commands: false, speed: true, transpose: true },
    sweep: { idle: 1, jumpCalls: 1, filterUnit: 2, track: true, pausesPulse: false, coarsePulse: false },
    restart: { lead: [0, 2], envelope: "instrument", playerEnvelope: [0, 15, 15, 0], alwaysGateOff: true, control: true },
    instrumentAdvance: ["pulse", "filter"], earlyGlobals: true, releaseAtLead: false, storesCallRate: true, firstPattern: 1, firstInstrument: 0, orderCommands: ["volume", "tempo"], voiceEnd: true,
    texts: { fields: { title: 39, author: 40, copyright: 0 }, joined: 40 }, nameLength: 8,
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
    clocks: { callsPerFrame: [1, 15], tempo: [3, 16], cycle: 1, advance: { row: "frame", motion: "call", wave: "call", pulse: "call", filter: "call" }, rules: { commandCall: 2, instrumentWithoutNote: "next-note" } },
    slide: { rates: ["register"], pausesOnRow: false }, lasts: "row", voiceCycle: 1, startTempo: true,
    vibrato: { depths: ["semitone", "register"], shape: "upwards first; semitone depth: 1 to 16 calls each way, the first direction half as long, the depth growing by 0 to 15 register units in each call; register depth in steps of 4: 1 to 255 calls each way, the first direction half as long, rounded up" },
    wave: { delay: "hold", minControl: 0, jumpNeedsControl: false, chords: true, detune: false, commands: false, speed: true, transpose: false },
    sweep: { idle: 0, jumpCalls: 0, filterUnit: 16, track: false, pausesPulse: false, coarsePulse: false },
    restart: { lead: [2, 2], envelope: "instrument", playerEnvelope: [0, 0, 0, 0], alwaysGateOff: true, control: false },
    instrumentAdvance: [], earlyGlobals: false, releaseAtLead: false, storesCallRate: true, firstPattern: 0, firstInstrument: 0, orderCommands: [], voiceEnd: false,
    texts: { fields: { title: 32, author: 32, copyright: 32 } }, nameLength: 32,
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
    clocks: { callsPerFrame: [1, 1], tempo: [2, 128], cycle: 16, advance: every("frame"), rules: { commandCall: 1, instrumentWithoutNote: "next-note" } },
    slide: { rates: ["register"], pausesOnRow: false }, lasts: "row", voiceCycle: 16, startTempo: true,
    vibrato: { depths: ["semitone"], shape: "centred on the note, 2 to 256 calls each way, the first direction half as long (a half step when that is not whole)" },
    wave: { delay: "wait", minControl: 0, jumpNeedsControl: false, chords: true, detune: false, commands: false, speed: false, transpose: false },
    sweep: { idle: 0, jumpCalls: 0, filterUnit: 16, track: false, pausesPulse: false, coarsePulse: false },
    restart: { lead: [2, 2], envelope: "instrument", playerEnvelope: [0, 0, 0, 0], alwaysGateOff: true, control: false },
    instrumentAdvance: [], earlyGlobals: false, releaseAtLead: false, storesCallRate: true, firstPattern: 0, firstInstrument: 0, orderCommands: [], voiceEnd: false,
    texts: { fields: { title: 0, author: 0, copyright: 0 } }, nameLength: 32,
    sources: {
      limits: "SIDFactoryII/drivers/sf2driver11_00.prg (header blocks), dist/documentation/notes_driver11.txt; 11.05 has 8 restart rows; songs: source/runtime/editor/utilities/editor_utils.h",
      tables: "header blocks of the driver",
      commands: "dist/documentation/notes_driver11.txt (pulse, tempo and volume commands from 11.02, delay from 11.04)",
      clocks: "register writes of a driver 11.00 song in a 6502 emulator",
      slideAndVibrato: "register writes of a driver 11.00 song in a 6502 emulator",
    },
  },
};
