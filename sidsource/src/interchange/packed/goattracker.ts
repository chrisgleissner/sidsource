// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Tunes packed by GoatTracker 2 (gt2reloc or the packer of the editor): the player is found by its code, its build options
// and table addresses are read from the instructions, and the song data is turned back into a .sng song.

import { readFileSync } from "node:fs";
import { decodeSections, FREQUENCIES, frequencyTable, packOptions, readSections, type DecodedData, type Sections, type SongTexts } from "./goattrackerData.js";
import { captureExecution, FRAME_CYCLES } from "../../verify/native/execution.js";
import type { Execution } from "../../verify/native/types.js";
import { gtText } from "../goattracker.js";
import { rebuildDifference } from "./goattrackerVerify.js";
import { matchPlayer, parsePlayerTemplate, type PlayerMatch, type PlayerTemplate } from "./playerTemplate.js";
import { PackedError, type WorkBudget, type DecodeOptions, type PackedFormat, type PackedImage, type PackedNote, type PackedSong } from "./types.js";

/** The player sources that differ, newest first: the source version and the releases that ship it. */
const SOURCES = [["2.76", "2.76 to 2.77"], ["2.73", "2.73 to 2.75"], ["2.68", "2.68 to 2.72"], ["2.63", "2.65 to 2.67"]] as const;

interface Template { releases: string; alternative: boolean; template: PlayerTemplate }

let templates: Template[] | undefined;
const playerTemplates = (): Template[] => templates ??= [false, true].flatMap((alternative) => SOURCES.map(([version, releases]) => ({
  releases, alternative,
  template: parsePlayerTemplate(readFileSync(new URL(`../../../data/goattracker-player/${alternative ? "altplayer" : "player"}-${version}.s`, import.meta.url), "utf8")),
})));

export interface GoatTrackerMatch {
  /** One reading of the player for every source that matches at this address. */
  readings: Array<{ releases: string; alternative: boolean; template: PlayerTemplate }>;
  start: number;
}

const hex = (value: number, digits = 4): string => `$${value.toString(16).toUpperCase().padStart(digits, "0")}`;

function memoryOf(image: PackedImage): { memory: Uint8Array; end: number } {
  const memory = new Uint8Array(0x10000);
  const end = Math.min(0x10000, image.load + image.data.length);
  memory.set(image.data.subarray(0, end - image.load), image.load);
  return { memory, end };
}

/** Places that are tried against the player sources: a file holds a few, and the bound keeps a crafted one fast. */
const MAX_CANDIDATES = 256;

/** Every GoatTracker player starts with `jmp mt_init` and `jmp mt_play`, two places in the code that follows. */
function recognise(image: PackedImage, budget: WorkBudget): GoatTrackerMatch | undefined {
  const { memory, end } = memoryOf(image);
  let tried = 0;
  const inside = (start: number, at: number): boolean => at > start + 5 && at < Math.min(end, start + 0x1000);
  for (let start = image.load; start + 6 < end && tried < MAX_CANDIDATES; start++) {
    if (memory[start] !== 0x4c || memory[start + 3] !== 0x4c) continue;
    const init = memory[start + 1]! | (memory[start + 2]! << 8), play = memory[start + 4]! | (memory[start + 5]! << 8);
    if (init === play || !inside(start, init) || !inside(start, play)) continue;
    tried++;
    const readings = playerTemplates().filter(({ template }) => { budget.check(); return matchPlayer(template, memory, start, end, () => true, budget.steps); });
    if (readings.length) return { readings, start };
  }
  return undefined;
}

/** The 10 bytes in front of a multispeed or half speed tune, which set the timer and run into the player. */
function timerCode(memory: Uint8Array, start: number, load: number): number | undefined {
  const at = start - 10;
  const code = [0xa2, -1, 0x8e, 0x04, 0xdc, 0xa2, -1, 0x8e, 0x05, 0xdc];
  if (at < load || code.some((byte, i) => byte >= 0 && memory[at + i] !== byte)) return undefined;
  return memory[at + 1]! | (memory[at + 6]! << 8);
}

/** Speed multiplier that the packer's timer value stands for: 0 is half speed. */
function multiplierOf(timer: number | undefined): { multiplier: number; ntsc?: boolean } {
  if (timer === undefined) return { multiplier: 1 };
  for (const [frame, ntsc] of [[0x4cc7, false], [0x42c6, true]] as const) {
    if (timer === frame * 2) return { multiplier: 0, ntsc };
    for (let m = 1; m <= 16; m++) if (timer === Math.floor(frame / m)) return { multiplier: m, ntsc };
  }
  throw new PackedError(`the timer value ${timer} in front of the player is not one GoatTracker writes`);
}

/** Where a PSID entry point ends up after the jumps in front of the player. */
function follow(memory: Uint8Array, address: number): number {
  for (let hops = 0; hops < 4 && memory[address] === 0x4c; hops++) address = memory[address + 1]! | (memory[address + 2]! << 8);
  return address;
}

/** Player calls compared for a file with code of its own in front of the player. */
const WRAPPER_CALLS = 3000;

interface Entry {
  /** Why the file's own code or header cannot be shown to play the song as the player's entry points do. */
  unverified?: string;
  /** Speed multiplier that the file's own code sets with CIA 1 timer A. */
  multiplier?: number;
  /** The file has code in front of the player that was run and compared. */
  checked?: boolean;
  /** Player calls per video frame as the file plays, when the header or the timer code decides it. */
  played?: number;
  /** The songs of the header do not all use the same timing. */
  mixedTiming?: boolean;
}

/** Init routines of packed tunes copy or relocate at most 64 KiB. */
const INIT_CYCLES = 2_000_000;

function runner(image: PackedImage, data: Uint8Array, budget: WorkBudget) {
  const clock = image.sid?.clock === "NTSC" ? "NTSC" : "PAL";
  return (initAddress: number, playAddress: number, song: number, maxCalls: number): Execution => {
    budget.check();
    const result = captureExecution({
      memory: [{ address: image.load, data }], initAddress, playAddress, a: song, x: 0, y: 0, clock,
      cyclesPerCall: FRAME_CYCLES[clock], sidAddresses: [0xd400], bankRegister: 0x35,
    }, { maxCalls, initBudget: INIT_CYCLES, spend: budget.cycles });
    budget.check();
    return result;
  };
}

/**
 * A packed tune is entered at the player: `jmp init`, `jmp play`. Other entry points are run next to the player's own, and
 * accepted when both write the same values to the SID in every call. The speed flags of the header say whether the player
 * is called once per video frame or from the CIA timer.
 */
function entryPoints(image: PackedImage, memory: Uint8Array, match: PlayerMatch, budget: WorkBudget): Entry {
  const sid = image.sid;
  if (!sid) return {};
  const { start } = match;
  const timer = timerCode(memory, start, image.load);
  const timed = timer === undefined ? start : start - 10;
  const init = match.symbols.get("mt_init"), play = match.symbols.get("mt_play");
  const direct = (address: number, entry: number, target: number | undefined): boolean => address === entry || follow(memory, address) === target;
  if (!sid.play) return { unverified: "the tune installs its own interrupt, which is not part of the player" };
  const directInit = sid.init === timed || direct(sid.init, start, init);
  const entry: Entry = {};
  if (!directInit || !direct(sid.play, start + 3, play)) {
    const clock = sid.clock === "NTSC" ? "NTSC" : "PAL";
    const run = runner(image, image.data, budget);
    for (let song = 0; song < Math.min(32, sid.songs); song++) {
      const file = run(sid.init, sid.play, song, WRAPPER_CALLS), player = run(timed, start + 3, song, WRAPPER_CALLS);
      if (file.failure || player.failure || !sameWrites(file, player)) return { unverified: "the file enters the player through code of its own, which changes what is played" };
      if (file.ciaTimer) entry.multiplier = Math.max(1, Math.round(FRAME_CYCLES[clock] / file.cyclesPerCall));
    }
    entry.checked = true;
  }

  const first = Math.max(0, sid.startSong - 1), cia = sid.cia[first] ?? false;
  if (sid.cia.some((flag) => flag !== cia)) entry.mixedTiming = true;
  // Timer code in front of the player runs only when the init address of the header is at it.
  const timerRuns = timer !== undefined && (sid.init === timed || !directInit);
  if (!cia) entry.played = 1;
  else if (!timerRuns && entry.multiplier === undefined) {
    // The KERNAL's timer: 60 calls a second, which is once per frame on NTSC.
    if (sid.clock === "NTSC") entry.played = 1;
    else return { ...entry, unverified: "the PSID header calls the player 60 times a second from the CIA timer, not once per PAL frame, which no GoatTracker speed multiplier gives" };
  }
  return entry;
}

function sameWrites(a: Execution, b: Execution): boolean {
  if (a.calls !== b.calls || a.value.length !== b.value.length) return false;
  return a.value.every((value, i) => value === b.value[i] && a.register[i] === b.register[i]) && a.first.every((from, i) => from === b.first[i]);
}

interface Reading { match: PlayerMatch; sections: Sections; data: DecodedData; entry: Entry; multiplier: number; releases: string; alternative: boolean }

/**
 * The multipliers that a PRG can have been packed with: it holds no timer code. The start tempo of a tune is six times the
 * multiplier less one unless the song sets another, and the self-check rejects a wrong choice that changes the player.
 */
function prgMultipliers(tempo: number | undefined): number[] {
  const m = ((tempo ?? 5) + 1) / 6;
  return Number.isInteger(m) && m > 1 && m <= 16 ? [m, 1] : [1, 2];
}

function decode(image: PackedImage, found: GoatTrackerMatch, options: DecodeOptions, budget: WorkBudget): PackedSong {
  const { memory, end } = memoryOf(image);
  const timer = timerCode(memory, found.start, image.load);
  const { multiplier: timed, ntsc } = multiplierOf(timer);
  const sid = image.sid;
  // The .sng fields have the size of the header's, so the stored bytes are kept as they are.
  const textBytes = sid?.textBytes;
  const texts: SongTexts = textBytes ? { name: gtText(textBytes[0]), author: gtText(textBytes[1]), copyright: gtText(textBytes[2]), textBytes } : { name: "", author: "", copyright: "" };
  let reading: Reading | undefined, reason: string | undefined;
  const releases: string[] = [];
  for (const candidate of found.readings) {
    let used = false;
    matchPlayer(candidate.template, memory, found.start, end, (match) => {
      try {
        budget.check();
        const entry = entryPoints(image, memory, match, budget);
        if (entry.unverified && !options.unverifiedEntry) throw new PackedError(entry.unverified);
        const sections = readSections(memory, end, match);
        const stored = !textBytes && match.symbols.get("NOAUTHORINFO") === 0 ? authorOf(memory, match.start) : undefined;
        let failure: PackedError | undefined;
        for (const packed of sid || timer !== undefined ? [timed] : prgMultipliers(match.symbols.get("DEFAULTTEMPO"))) {
          const multiplier = entry.multiplier ?? packed;
          try {
            const data = decodeSections(sections, match, multiplier, stored ? { ...texts, author: gtText(stored) } : texts, packed);
            // Proof: the image built from the decoded song is the image in the file.
            const differs = rebuildDifference(memory, end, { template: candidate.template, match, sections, data, options: packOptions(match, sections), multiplier, packedMultiplier: packed });
            if (differs) throw new PackedError(`the decoded song does not build the same file: ${differs} differs`);
          } catch (error) {
            if (!(error instanceof PackedError)) throw error;
            failure ??= error;
            continue;
          }
          reading ??= { match, sections, data: decodeSections(sections, match, multiplier, stored ? { ...texts, author: gtText(stored) } : texts, packed), entry, multiplier, releases: candidate.releases, alternative: candidate.alternative };
          failure = undefined;
          break;
        }
        if (failure) throw failure;
        used = true;
        return true;
      } catch (error) {
        if (!(error instanceof PackedError)) throw error;
        reason ??= error.message;
        return false;
      }
    });
    if (used) releases.push(candidate.releases);
  }
  budget.check();
  if (!reading) throw new PackedError(reason ?? "the data behind the player could not be read");
  return describe(image, memory, end, reading, releases, ntsc, leftovers(image, reading, budget));
}

/** Player calls compared to find out what bytes left over from a run change. */
const LEFTOVER_CALLS = 1000;
const REGISTERS = ["frequency", "frequency", "pulse width", "pulse width", "control", "AD", "SR"];

/**
 * The player stores into some of its own operands and variables. A file saved after it had run starts with the values of
 * that run; the song starts with the player's own. Both are played to see whether that changes what the SID gets.
 */
function leftovers(image: PackedImage, reading: Reading, budget: WorkBudget): PackedNote | undefined {
  const { match } = reading;
  if (!match.dirtyVariables.length) return undefined;
  const clean = Uint8Array.from(image.data);
  for (const { address, value } of match.dirtyVariables) if (address >= image.load && address - image.load < clean.length) clean[address - image.load] = value;
  const songs = Math.min(32, image.sid?.songs ?? reading.data.songs);
  const lost = (what: string): PackedNote => ({ severity: "approx", code: "unpack.leftovers", message: `Changed player bytes in the file ${what}; the song does not keep them.` });
  try {
    for (let song = 0; song < songs; song++) {
      const file = runner(image, image.data, budget)(match.start, match.start + 3, song, LEFTOVER_CALLS);
      const plain = runner(image, clean, budget)(match.start, match.start + 3, song, LEFTOVER_CALLS);
      if (sameWrites(file, plain)) continue;
      let at = 0;
      while (at < file.value.length && file.value[at] === plain.value[at] && file.register[at] === plain.register[at]) at++;
      const register = file.register[at] ?? plain.register[at] ?? 0;
      const name = register < 21 ? REGISTERS[register % 7] : register === 24 ? "volume and filter mode" : "filter";
      return lost(`alter the ${name} register $${(0xd400 + register).toString(16).toUpperCase()}`);
    }
  } catch (error) {
    if (!(error instanceof PackedError)) throw error;
    return lost("could not be checked in the time limit");
  }
  return undefined;
}

function pitchesOf(memory: Uint8Array, match: PlayerMatch, sections: Sections): { first: number; values: number[] } {
  if (sections.tuning.kind === "default") return { first: 0, values: [...FREQUENCIES] };
  const first = match.symbols.get("FIRSTNOTE") ?? 0;
  return { first, values: frequencyTable(sections.tuning, first, memory, match, sections) };
}

/** A player built with author info holds the author's name at offset 32; a PRG has no other place for it. */
function authorOf(memory: Uint8Array, start: number): Uint8Array {
  const field = memory.slice(start + 0x20, start + 0x40);
  let end = field.length;
  while (end && field[end - 1] === 0x20) end--;
  field.fill(0, end);
  return field;
}

function describe(image: PackedImage, memory: Uint8Array, end: number, reading: Reading, releases: string[], ntsc: boolean | undefined, leftover: PackedNote | undefined): PackedSong {
  const { match, sections, data, entry } = reading;
  // The multiplier the data was packed with, and the one the file is played at.
  const packedFor = reading.multiplier;
  const multiplier = entry.played ?? packedFor;
  const flag = (name: string): boolean => match.symbols.get(name) === 1;
  const sid = image.sid;
  const first = releases[releases.length - 1]!.split(" to ")[0]!, last = releases[0]!.split(" to ")[1]!;
  const player = `GoatTracker ${first} to ${last}`;
  const features = [
    [flag("SOUNDSUPPORT"), "sound effects"], [flag("VOLSUPPORT"), "volume changes"], [flag("BUFFEREDWRITES"), "buffered writes"],
    [flag("ZPGHOSTREGS"), "zero page ghost registers"], [flag("GHOSTREGS") && !flag("ZPGHOSTREGS"), "full buffering"], [match.symbols.get("NOAUTHORINFO") === 0, "author info"],
    [flag("NOPULSE"), "no pulse"], [flag("NOFILTER"), "no filter"], [flag("SIMPLEPULSE") && !flag("NOPULSE"), "simple pulse"],
    [match.symbols.has("FIRSTWAVEPARAM") || match.symbols.has("GATETIMERPARAM"), "fixed instrument parameters"], [flag("NOEFFECTS"), "no pattern commands"],
    [reading.alternative, "hard restart writes AD before SR"],
    [match.symbols.get("PULSEOPTIMIZATION") === 0, "pulse on every call (-O0)"], [match.symbols.get("REALTIMEOPTIMIZATION") === 0, "effects on every call (-R0)"],
  ].flatMap(([on, name]) => (on ? [name as string] : []));
  const ad = match.symbols.get("ADPARAM"), sr = match.symbols.get("SRPARAM");
  const hardRestartAdsr = ad === undefined || sr === undefined ? 0x0f00 : (ad << 8) | sr;
  const { tuning } = sections;
  const clock = sid && sid.clock !== "unknown" ? sid.clock : ntsc === undefined ? undefined : ntsc ? "NTSC" : "PAL";

  const notes: PackedNote[] = [{
    severity: "info", code: "unpack.not-stored",
    message: `A packed tune does not hold instrument names, unused patterns, instruments and table rows, or editor settings. Decoded: ${data.songs} song${data.songs === 1 ? "" : "s"}, ${data.patterns} patterns, ${data.instruments} instruments, ${data.tableRows.join("/")} rows of the wave, pulse, filter and speed tables. Instruments and patterns are numbered as the player numbers them, and equal table parts are stored once.`,
  }];
  const settings = [`-O${match.symbols.get("PULSEOPTIMIZATION") === 0 ? 0 : 1}`, `-R${match.symbols.get("REALTIMEOPTIMIZATION") === 0 ? 0 : 1}`, `-S${packedFor}`, `-A${hardRestartAdsr.toString(16).toUpperCase().padStart(4, "0")}`];
  notes.push({ severity: "info", code: "unpack.player-settings", message: `The song file has no speed multiplier, hard restart ADSR, SID model or clock. This tune was packed with ${settings.join(" ")}${packedFor === 1 ? "" : ` (${packedFor === 0 ? "half speed" : `${packedFor} player calls per frame`})`}${clock ? `, ${clock}` : ""}${sid && sid.model !== "unknown" ? `, ${sid.model}` : ""}.` });
  if (!sid && timerCode(memory, match.start, image.load) === undefined) notes.push({ severity: "approx", code: "unpack.speed-unknown", message: `A PRG does not hold the speed multiplier. ${multiplier === 1 ? "1 is assumed" : `${multiplier} is taken from the start tempo and the player`}.` });
  if (tuning.kind === "pitch") notes.push({ severity: "info", code: "unpack.tuning", message: `The tune is tuned to A-4 = ${tuning.hz} Hz (GoatTracker -G${tuning.hz}), which a song file does not hold.` });
  if (tuning.kind === "custom") notes.push({ severity: "info", code: "unpack.tuning", message: "The tune has a frequency table of its own, which a song file does not hold." });
  if (multiplier !== packedFor) notes.push({ severity: "approx", code: "unpack.timing", message: `Packed for -S${packedFor}, but the header and entry points play it ${multiplier} time${multiplier === 1 ? "" : "s"} per frame.` });
  if (entry.mixedTiming) notes.push({ severity: "approx", code: "unpack.timing-songs", message: "The songs of the file differ in timing; the start song's is used." });
  if (leftover) notes.push(leftover);
  if (reading.entry.unverified) notes.push({ severity: "approx", code: "unpack.entry", message: `Only the song data is verified: ${reading.entry.unverified}.` });
  if (reading.entry.checked) notes.push({ severity: "info", code: "unpack.entry", message: "The file's own code in front of the player is not part of the song; it writes what the player writes." });
  if (sid && sid.songs !== data.songs) notes.push({ severity: "info", code: "unpack.songs", message: `The file header names ${sid.songs} songs and the player's song table has ${data.songs}.` });

  const from = match.start - (timerCode(memory, match.start, image.load) === undefined ? 0 : 10);
  const extra = [...memory.subarray(image.load, from), ...memory.subarray(Math.max(sections.end, image.load), end)];
  if (extra.some((byte) => byte !== 0)) {
    notes.push({ severity: "info", code: "unpack.extra-bytes", message: `${extra.length} bytes of the file are not part of the player or the song data and are not in the song.` });
  }
  return {
    bytes: data.sng, player, notes,
    settings: {
      speed: multiplier, hardRestartAdsr, ...(tuning.kind === "pitch" ? { tuningHz: tuning.hz } : {}), ...(tuning.kind === "custom" ? { customTuning: true } : {}),
      ...(clock ? { clock } : {}), ...(sid ? { model: sid.model } : {}), pitches: pitchesOf(memory, match, sections),
      alternative: reading.alternative, buffered: flag("BUFFEREDWRITES"),
      pulseOptimization: match.symbols.get("PULSEOPTIMIZATION") !== 0, realtimeOptimization: match.symbols.get("REALTIMEOPTIMIZATION") !== 0, ...(["2.67", "2.72"].includes(last) ? { olderPlayer: player } : {}),
    },
    facts: {
      player, playerAddress: hex(match.start), songs: data.songs, patterns: data.patterns, instruments: data.instruments,
      multiplier, hardRestartAdsr: hex(hardRestartAdsr), options: features, ...(tuning.kind === "pitch" ? { tuningHz: tuning.hz } : {}),
    },
  };
}

export const GOATTRACKER_PACKED: PackedFormat<GoatTrackerMatch> = { id: "goattracker", name: "GoatTracker 2 packed tune", target: "goattracker", recognise, decode };
