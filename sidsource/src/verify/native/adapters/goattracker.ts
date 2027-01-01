// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Native adapter of GoatTracker and GTUltra songs: the editor's own relocator, `gt2reloc`, builds a PSID from the song
 * file, and the PSID is the machine image. `GT2RELOC` names the relocator of GoatTracker 2.77, `GTULTRA_RELOC` that of
 * GTUltra, which plays songs that carry GTUltra's settings or have more than three channels. The relocator is built
 * locally, so the sources next to it (`../src`, relative to the binary) are pinned and the hash of the binary is
 * recorded and the binary must pass the known-answer test of `goattrackerKnownAnswer.ts`.
 *
 * The values below are read from the player sources of those versions, never from captured output.
 *
 * Startup (`src/player.s`, `mt_init`, `mt_initchn`, `mt_execchn`; `src/greloc.c`, `DEFAULTTEMPO`): the first player call
 * only initialises the channels, with a tick counter of 1. The second call runs tick 0 with no note, the third reloads
 * the counter with `DEFAULTTEMPO`, and tick 0 of the first row follows `DEFAULTTEMPO` calls later, in call
 * `DEFAULTTEMPO + 3`. So `DEFAULTTEMPO + 2` calls come before the first row. `DEFAULTTEMPO` is the attack/decay value of
 * instrument 63 minus 1 when that instrument has no wave table and the value is at least 2, else six times the speed
 * multiplier minus 1 (5 for multiplier 0). Tempo commands of the song act from the first row on.
 *
 * Restart window (`src/player.s`, `mt_gatetimer`): the player releases the gate and writes the hard restart envelope
 * when the tick counter equals the instrument's gate timer (bits 0 to 5), so that many calls before the next note.
 * Bit 7 switches the hard restart off; bit 6 (legato) also keeps the gate.
 *
 * Subtunes: the adapter counts them in the song file. The relocator leaves out a subtune with an empty voice and numbers
 * the following ones anew, so a PSID with fewer subtunes than the file is a failure.
 *
 * SID model: GTUltra stores it in its settings (`gsong.c`). A plain song file has none; GoatTracker's default is the 6581
 * (`sidmodel` in `goattrk2.c`).
 */

import fs from "node:fs/promises";
import path from "node:path";

import { CLOCK_HZ } from "../execution.js";
import type { ClockName, RestartWindow } from "../types.js";
import type { NativeAdapter, NativeFailure, NativeOptions, NativeProject } from "./adapter.js";
import { readGoatTracker, type GtContainer } from "./goattrackerContainer.js";
import { KNOWN_ANSWERS } from "./goattrackerKnownAnswer.js";
import { AdapterError, failureOf, hashFiles, readToolFile, runTool, sha256, withTempDir } from "./pinnedTool.js";
import { restartWindowByEnvelope } from "./restartWindow.js";

type Editor = { name: keyof typeof KNOWN_ANSWERS; version: string; variable: "GT2RELOC" | "GTULTRA_RELOC"; sources: readonly string[]; pins: readonly string[] };

const COMMON_SOURCES = ["gt2reloc.c", "greloc.c", "gsong.c", "gplay.c", "gtable.c", "gcommon.h", "player.s", "altplayer.s"];

export const GOATTRACKER_EDITOR: Editor = {
  name: "GoatTracker", version: "2.77", variable: "GT2RELOC", sources: COMMON_SOURCES,
  pins: ["91aa32eb1305f2302a6cc5763cf2676fa99165152b44d57068b7e3d30dbeb649"],
};

export const GTULTRA_EDITOR: Editor = {
  name: "GTUltra", version: "1.5.8", variable: "GTULTRA_RELOC",
  sources: [...COMMON_SOURCES, "player3.s", "player9.s", "altplayer3.s", "altplayer9.s"],
  pins: ["8ea107662cf1f49702ff48b219cca6c86bca0e7ac079cdc80365012887723dcc"],
};

/** GoatTracker's defaults for the settings that a plain song file does not store (`src/gt2reloc.c`). */
const DEFAULT_MULTIPLIER = 1;
const DEFAULT_AD_PARAM = 0x0f00;
const DEFAULT_SID_MODEL = "6581";

/** The settings block of a GTUltra song with the editor's defaults (`src/gsong.c`, `src/gt2stereo.c`). */
function gtUltraSettingsBlock(multiplier: number, adParam: number, channels: number): Buffer {
  const block = Buffer.alloc(19);
  // Tag, fine vibrato, pulse optimisation, realtime optimisation, NTSC, SID model.
  block.set([0x1f, 1, 1, 1, 0, 0]);
  block.writeUInt32LE(adParam, 6);
  block.writeUInt32LE(multiplier, 10);
  block.writeUInt32LE(channels, 14);
  block[18] = 1; // stereo mode
  return block;
}

/** `DEFAULTTEMPO + 2`; see the start of this file. */
export const gtStartupCalls = (defaultTempo: number): number => defaultTempo + 2;

export function gtDefaultTempo(song: GtContainer, multiplier: number): number {
  const last = song.instruments[62];
  if (last && last.ad >= 2 && !last.wavePointer) return last.ad - 1;
  return multiplier ? multiplier * 6 - 1 : 5;
}

/** Cycles between player calls: a video frame at single speed, else the CIA timer that the relocated PSID sets. */
export function gtCyclesPerCall(clock: ClockName, multiplier: number): number {
  if (multiplier === 1) return clock === "PAL" ? 63 * 312 : 65 * 263;
  const latch = clock === "PAL" ? 0x4cc7 : 0x42c6;
  return (multiplier ? Math.floor(latch / multiplier) : latch * 2) + 1;
}

/** Runs the relocator on a song file. `extra` are further command line options. */
export async function relocate(binary: string, song: Uint8Array, extra: readonly string[], options: NativeOptions): Promise<Buffer> {
  return withTempDir(async (dir) => {
    await fs.writeFile(path.join(dir, "song.sng"), song);
    const out = path.join(dir, "song.sid");
    // HOME is the private directory, so that no settings file of the user is read. GTUltra's build opens SDL.
    const env = { HOME: dir, PATH: options.env.PATH ?? "/usr/bin:/bin", SDL_VIDEODRIVER: "dummy", SDL_AUDIODRIVER: "dummy" };
    // Names relative to the working folder: the relocator copies them into small buffers (MAX_FILENAME is 60 bytes in
    // GTUltra's greloc.c), which a long TMPDIR overflows.
    await runTool(binary, ["song.sng", "song.sid", ...extra], dir, env, options);
    try {
      return await fs.readFile(out);
    } catch {
      throw new AdapterError("player-failed", "the relocator wrote no file");
    }
  });
}

/**
 * The relocator's command line and the song that it reads. Both relocators get the editor's defaults for a plain song.
 * GTUltra's takes its settings only from the song, so the default settings block is appended to the copy that it reads;
 * without one it would relocate with all settings zero. Its player for more than three channels only assembles with
 * buffered register writes.
 */
function invocation(editor: Editor, project: Uint8Array, plain: { multiplier: number; adParam: number; channels: number; hasSettings: boolean }) {
  const { multiplier, adParam, channels, hasSettings } = plain;
  if (editor !== GTULTRA_EDITOR) return { input: project, args: [`-S${multiplier}`, `-A${adParam.toString(16).padStart(4, "0")}`, "-P"] };
  const input = hasSettings ? project : Buffer.concat([project, gtUltraSettingsBlock(multiplier, adParam, channels)]);
  return { input, args: [`-U${channels}`, ...(channels > 3 ? ["-B1"] : [])] };
}

/** Binaries, by editor and hash, that have been tested in this process. */
const tested = new Map<string, boolean>();

async function requireKnownAnswers(editor: Editor, binary: string, binaryHash: string, options: NativeOptions): Promise<void> {
  const key = `${editor.name} ${binaryHash}`;
  let right = tested.get(key);
  if (right === undefined) {
    right = true;
    for (const { song, channels, psid } of KNOWN_ANSWERS[editor.name]) {
      const { input, args } = invocation(editor, song, { multiplier: DEFAULT_MULTIPLIER, adParam: DEFAULT_AD_PARAM, channels, hasSettings: false });
      if (sha256(await relocate(binary, input, args, options)) !== psid) { right = false; break; }
    }
    tested.set(key, right);
  }
  if (!right) throw new AdapterError("player-unverified", `${binary} does not build the known PSID files of ${editor.name} ${editor.version}`);
}

/** The fields of the PSID that the relocator writes. */
function readPsid(bytes: Buffer) {
  if (bytes.length < 0x7e || bytes.toString("latin1", 0, 4) !== "PSID") throw new AdapterError("player-failed", "the relocator wrote no PSID");
  const version = bytes.readUInt16BE(4);
  const offset = bytes.readUInt16BE(6);
  const load = bytes.readUInt16BE(8) || bytes.readUInt16LE(offset);
  const data = bytes.subarray(bytes.readUInt16BE(8) ? offset : offset + 2);
  const sidAddresses = [0xd400];
  for (const [minimum, at] of [[3, 0x7a], [4, 0x7b]] as const) if (version >= minimum && bytes[at]) sidAddresses.push(0xd000 + bytes[at]! * 16);
  return { load, data, init: bytes.readUInt16BE(10), play: bytes.readUInt16BE(12), songs: bytes.readUInt16BE(14), sidAddresses };
}

function restartWindowOf(song: GtContainer): RestartWindow {
  const calls = (gateTimer: number) => (gateTimer & 0xc0 ? 0 : Math.min(3, gateTimer & 0x3f));
  return restartWindowByEnvelope(song.instruments.map((i) => ({ ad: i.ad, sr: i.sr, calls: calls(i.gateTimer) })));
}

async function load(project: Uint8Array, options: NativeOptions): Promise<NativeProject> {
  const song = readGoatTracker(project);
  const ultra = song.settings !== undefined || song.channels > 3;
  const editor = ultra ? GTULTRA_EDITOR : GOATTRACKER_EDITOR;
  if (![3, 6, 9].includes(song.channels)) throw new AdapterError("no-adapter", `a song of ${song.channels} channels has no PSID`);

  const binary = options.env[editor.variable];
  if (!binary) throw new AdapterError("player-unavailable", `${editor.variable} does not name the gt2reloc of ${editor.name}`);
  const binaryHash = sha256(await readToolFile(binary));
  const sources = await hashFiles(path.join(path.dirname(binary), "..", "src"), editor.sources)
    .catch((error: unknown) => { throw error instanceof AdapterError ? new AdapterError("player-unverified", `the sources of ${editor.name} next to ${binary} are not complete`) : error; });
  if (!editor.pins.includes(sources)) throw new AdapterError("player-unverified", `the sources of ${editor.name} next to ${binary} are not the pinned version ${editor.version}`);

  const settings = song.settings;
  const multiplier = settings?.multiplier ?? DEFAULT_MULTIPLIER;
  const clock: ClockName = settings?.ntsc ? "NTSC" : "PAL";
  const adParam = settings?.adParam ?? DEFAULT_AD_PARAM;
  if (multiplier > 16) throw new AdapterError("no-adapter", `speed multiplier ${multiplier} is out of range`);
  const tempo = gtDefaultTempo(song, multiplier);
  if (tempo < 2) throw new AdapterError("no-adapter", "the song starts with a funk tempo set by instrument 63");

  await requireKnownAnswers(editor, binary, binaryHash, options);
  const buffered = song.channels > 3;
  const { input, args } = invocation(editor, project, { multiplier, adParam, channels: song.channels, hasSettings: settings !== undefined });
  const psid = readPsid(await relocate(binary, input, args, options));
  // Nine and more channels take two subtunes of the file for one of the PSID.
  const subtunes = song.channels >= 9 ? Math.ceil(song.subtunes.length / 2) : song.subtunes.length;
  if (psid.songs !== subtunes) {
    const empty = song.subtunes.flatMap((complete, i) => (complete ? [] : [i + 1]));
    throw new AdapterError("player-failed", `the relocator exports ${psid.songs} of ${subtunes} subtunes`
      + (empty.length ? `; subtune ${empty.join(", ")} of the file has an empty voice and is left out` : ""));
  }
  const sidModel = settings?.sidModel ?? DEFAULT_SID_MODEL;

  const reason = "the song file does not store it; the default of the editor is used";
  // No song file stores the SID addresses: the relocator takes them as an option.
  const addresses = psid.sidAddresses.length > 1 ? [{ field: "sidAddresses", value: psid.sidAddresses.map((a) => `$${a.toString(16).toUpperCase()}`).join(", "), reason }] : [];
  const assumptions = settings ? addresses : [
    { field: "clock", value: clock, reason },
    { field: "callRate", value: CLOCK_HZ[clock] / gtCyclesPerCall(clock, multiplier), reason },
    { field: "speedMultiplier", value: multiplier, reason },
    { field: "hardRestartAdsr", value: adParam, reason },
    { field: "sidModel", value: sidModel, reason },
    ...addresses,
  ];
  const restartWindow = restartWindowOf(song);
  const image = {
    memory: [{ address: psid.load, data: new Uint8Array(psid.data) }],
    initAddress: psid.init,
    playAddress: psid.play,
    clock,
    cyclesPerCall: gtCyclesPerCall(clock, multiplier),
    sidAddresses: psid.sidAddresses,
    sidModels: psid.sidAddresses.map(() => sidModel),
    bankRegister: psid.load + psid.data.length <= 0xa000 ? 0x37 : 0x35,
  };
  return {
    player: {
      name: editor.name, version: editor.version, sha256: sources,
      options: { binarySha256: binaryHash, buffered, multiplier, clock, hardRestartAdsr: adParam, channels: song.channels },
    },
    subtunes: Array.from({ length: psid.songs }, (_, a) => ({ image: { ...image, a }, startupCalls: gtStartupCalls(tempo), restartWindow })),
    assumptions,
  };
}

export const goatTrackerAdapter: NativeAdapter = {
  format: "goattracker",
  load: (project, options): Promise<NativeProject | NativeFailure> => load(project, options).catch(failureOf),
};
