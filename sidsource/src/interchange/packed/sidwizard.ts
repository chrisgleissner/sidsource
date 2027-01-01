// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Tunes saved by SID-Maker, SID-Wizard's exporter: the player is found by its fingerprint, the tables by the addresses in
// its instructions, and the music data is turned back into an .swm or .sws module. The module is accepted only when
// building the data again from it, as the exporter does, gives the bytes of the file.

import { parseSwm, writeSwm, type SwmModule } from "../swm.js";
import { packSidWizard, readSidWizardData, sidWizardModule, type SwParts, type SwPointers } from "./sidwizardData.js";
import { fingerprint, matchSidWizardPlayer, sidWizardPlayers, type SwPlayer, type SwPlayerMatch } from "./sidwizardPlayer.js";
import { PackedError, type DecodeOptions, type PackedFormat, type PackedImage, type PackedNote, type PackedSong } from "./types.js";

const POINTERS = ["subtuneadd", "tempoptadd", "tempotbadd", "chordptadd", "chordtbadd", "insptloadd", "inspthiadd", "ptnptloadd", "ptnpthiadd"] as const;
const PLAYER_NAMES: Record<string, string> = { normal: "normal", medium: "medium", light: "light", extra: "extra", bare: "bare", demo: "demo" };

const hex = (value: number, digits = 4): string => `$${value.toString(16).toUpperCase().padStart(digits, "0")}`;

function memoryOf(image: PackedImage): { memory: Uint8Array; end: number } {
  const memory = new Uint8Array(0x10000);
  const end = Math.min(0x10000, image.load + image.data.length);
  memory.set(image.data.subarray(0, end - image.load), image.load);
  return { memory, end };
}

/** The player starts the file, or follows the code that sets the timer of a multispeed tune; both fit in one page. */
function recognise(image: PackedImage): SwPlayerMatch | undefined {
  // Bounded work without a budget: nothing is emulated, and at most one page boundary is compared with each known player.
  const { memory, end } = memoryOf(image);
  for (let start = (image.load + 0xff) & 0xff00; start < Math.min(end, image.load + 0x100); start += 0x100) {
    const match = matchSidWizardPlayer(memory, start, end);
    if (match) return match;
  }
  return undefined;
}

/** The second or third SID that an address number of the module stands for (`CalcSIDaddID` of settings.cfg). */
function sidAddress(id: number): number | undefined {
  const typical = [0xd420, 0xd500, 0xd600, 0xd7e0, 0xde00, 0xdf00];
  if (id < typical.length) return typical[id]!;
  const high = [0xd4, 0xd5, 0xd6, 0xd7, 0xde, 0xdf][(id - 4) >> 3];
  return high === undefined ? undefined : (high << 8) | (((id - 4) * 32) & 0xff);
}

/** The timer code in front of a multispeed tune: undefined when the file starts with the player. */
function timerBlock(memory: Uint8Array, from: number, start: number): { play: number } | undefined {
  if (from === start) return undefined;
  const pages = (start >> 8) - 0x10;
  for (const block of sidWizardPlayers().cia) {
    if (block.length !== start - from) continue;
    const code = memory.slice(from, start);
    for (const i of block.reloc) code[i] = 0;
    for (const at of block.frames) code.fill(0, at, at + 9);
    if (fingerprint(code) === block.hash) return { play: from + block.play };
  }
  throw new PackedError(`the code in front of the player at ${hex(start)} is not SID-Maker's timer code (${pages < 0 ? "below" : "above"} $1000)`);
}

/** Pointer values that the player's instructions name; all instructions must agree. */
function pointersOf(memory: Uint8Array, start: number, player: SwPlayer): { pointers: Partial<SwPointers>; operands: number[] } {
  const pointers: Partial<SwPointers> = {};
  const operands = player.slots.map(([at]) => memory[start + at]! | (memory[start + at + 1]! << 8));
  player.slots.forEach(([, pointer, adjust], i) => {
    // Without subtune support the first instructions name the sequences themselves.
    if (!player.subtunes && i < 3 * player.sids) return;
    pointers[POINTERS[pointer]!] ??= (operands[i]! - adjust) & 0xffff;
  });
  return { pointers, operands };
}

interface Header { sids: number; bytes: Uint8Array; sequences: number; patterns: number; instruments: number; chordLength: number; tempoLength: number; speed: number }

function headerOf(memory: Uint8Array, start: number, player: SwPlayer): Header {
  const bytes = memory.slice(start + player.header, start + player.header + 64);
  const magic = Buffer.from(bytes.subarray(0, 4)).toString("latin1");
  if (magic === "SWMT" || magic === "SWMQ" || player.sids > 2) throw new PackedError("the tune plays three or four SIDs; only modules for one or two can be written");
  if (magic !== (player.sids === 1 ? "SWM1" : "SWMS")) throw new PackedError("the tune header that the exporter copies into the player is overwritten");
  return {
    sids: player.sids, bytes, speed: bytes[4]!,
    sequences: bytes[12]!, patterns: bytes[13]!, instruments: bytes[14]!, chordLength: bytes[15]!, tempoLength: bytes[16]!,
  };
}

/** The first place where the data built from the module differs from the file, or undefined. */
function rebuildDifference(memory: Uint8Array, end: number, start: number, player: SwPlayer, module: SwmModule, header: Header): string | undefined {
  const base = start + player.length;
  const parts: SwParts = {
    sequences: module.sequences, patterns: module.patterns.map((p) => ({ data: p.packed!, rows: p.length })),
    instruments: module.instruments.map((i) => i.data), chordTable: module.chordTable, tempoTable: module.tempoTable,
    tempos: Uint8Array.from(module.subtuneTempos.flat()),
  };
  const packed = packSidWizard(parts, base, player.sids);
  if (base + packed.data.length !== end) return `the file ends at ${hex(end)}, the song data at ${hex(base + packed.data.length)}`;
  for (let i = 0; i < packed.data.length; i++) {
    if (!packed.unused[i] && memory[base + i] !== packed.data[i]) return `the byte at ${hex(base + i)} (song data) differs`;
  }
  for (const [i, [at, pointer, adjust]] of player.slots.entries()) {
    const expected = !player.subtunes && i < 3 * player.sids ? packed.sequenceAt[i]! : (packed.pointers[POINTERS[pointer]!] + adjust) & 0xffff;
    if ((memory[start + at]! | (memory[start + at + 1]! << 8)) !== expected) return `the address at ${hex(start + at)} (player) differs`;
  }
  const speed = memory[start + player.frameSpeed];
  if (speed !== header.speed) return `the frame speed in the player (${speed}) differs from the tune header (${header.speed})`;
  for (const [chip, slots] of player.sidSlots.entries()) {
    const id = memory[start + player.sidIds[chip]!]!;
    if (id !== header.bytes[22 + chip]) return "the SID address number in the player differs from the tune header";
    const address = sidAddress(id);
    if (address === undefined) return `SID address number ${id} is out of range`;
    for (const [at, register] of slots) {
      if ((memory[start + at]! | (memory[start + at + 1]! << 8)) !== address + register) return `the SID address at ${hex(start + at)} (player) differs`;
    }
  }
  return undefined;
}

/** The register values of the player's note table, and the note that its first one is (C-0 is 0). */
function pitchesOf(memory: Uint8Array, start: number, player: SwPlayer): { first: number; values: number[] } {
  const values = Array.from({ length: 95 }, (_, i) => memory[start + player.freqLow + i]! | (memory[start + player.freqHigh + i]! << 8));
  // 278 is C-0 of a PAL machine at A-4 = 440 Hz.
  return { first: Math.max(0, Math.round(12 * Math.log2(values[0]! / 278))), values };
}

/** The module is read as SID-Wizard 1.8 and 1.9 play it, which older players do not in every detail. */
export const releaseNotes = (release: string): PackedNote[] => (Number(release) >= 1.8 ? [] : [{ severity: "approx", code: "unpack.older-player", message: `The tune has the player of SID-Wizard ${release}; it is converted as SID-Wizard 1.9 plays its data, which can differ in what is heard.` }]);

/** The other players leave out, or add, features of the normal player, which is the one the importer follows. */
const playerNotes = (name: string): PackedNote[] => (name === "normal" ? [] : [{ severity: "approx", code: "unpack.player-type", message: `The tune has the ${name} player of SID-Wizard; it is converted as the normal player plays its data, which can differ in what is heard.` }]);

function decode(image: PackedImage, match: SwPlayerMatch, options: DecodeOptions): PackedSong {
  const { player, start, played } = match;
  const { memory, end } = memoryOf(image);
  const header = headerOf(memory, start, player);
  const { pointers } = pointersOf(memory, start, player);
  const parts = readSidWizardData(memory, end, start + player.length, player.sids, header, pointers);
  const bytes = writeSwm(sidWizardModule(header.bytes, parts, player.sids), { limits: "reader" });
  // The check reads the module that is returned, not the parts it was written from.
  const module = parseSwm(bytes);
  const difference = rebuildDifference(memory, end, start, player, module, header);
  if (difference) throw new PackedError(`the song data does not build the file again: ${difference}`);

  const release = player.version;
  const notes: PackedNote[] = [{ severity: "info", code: "unpack.instrument-names", message: "A tune holds no instrument names; the instruments are unnamed." }];
  if (played) notes.push({ severity: "approx", code: "unpack.player-variables", message: "Player variables differ from a freshly saved tune, as in a file saved after it played; that the player sets all of them when it starts is not checked." });
  notes.push(...releaseNotes(release), ...playerNotes(PLAYER_NAMES[player.name]!));

  const tuningHash = fingerprint([...memory.subarray(start + player.freqHigh, start + player.freqHigh + 95), ...memory.subarray(start + player.freqLow, start + player.freqLow + 95)]);
  const tuning = sidWizardPlayers().tunings[tuningHash];
  if (tuning === undefined) throw new PackedError("the frequency table is not one of SID-Maker's");

  const timer = timerBlock(memory, image.load, start);
  const entry = timer ? { init: image.load, play: timer.play } : { init: start, play: start + 3 };
  if (image.sid && (image.sid.init !== entry.init || image.sid.play !== entry.play)) {
    const reason = `the file starts at ${hex(image.sid.init)} and plays at ${image.sid.play ? hex(image.sid.play) : "its own interrupt"}, not as SID-Maker saves it`;
    if (!options.unverifiedEntry) throw new PackedError(reason);
    notes.push({ severity: "approx", code: "unpack.entry", message: `The song is decoded, but ${reason}; how the file plays it is not checked.` });
  }

  // SID-Maker's multispeed files set the CIA timer and the header's speed bit; single-speed files have neither.
  const cia = image.sid?.cia[image.sid.startSong - 1];
  // Without the bit the file is called once per frame, and the timer the tune sets is not used.
  const speed = cia === false ? 1 : header.speed;
  if (cia !== undefined && cia !== Boolean(timer)) {
    const reason = `the speed flag of the header ${timer ? "is not set for a tune with a timer" : "asks for the CIA timer, which the file does not set"}`;
    if (!options.unverifiedEntry) throw new PackedError(reason);
    notes.push({ severity: "approx", code: "unpack.timing", message: `The song is decoded, but ${reason}; it is converted at ${speed} player call${speed === 1 ? "" : "s"} per frame${timer ? ", as the header plays it" : ", which is not the rate of the timer"}.` });
  }

  const subtunes = module.subtuneTempos.length;
  const pitches = pitchesOf(memory, start, player);
  return {
    bytes: speed === module.speed ? bytes : writeSwm({ ...module, speed }, { limits: "reader" }),
    player: `SID-Wizard ${release} ${PLAYER_NAMES[player.name]} player`,
    notes,
    settings: {
      speed, hardRestartAdsr: 0x0f00, pitches, alternative: false, buffered: false, pulseOptimization: false, realtimeOptimization: false,
      ...(tuning === "ntsc" ? { clock: "NTSC" } : image.sid && image.sid.clock !== "unknown" ? { clock: image.sid.clock } : {}),
      ...(tuning === "verdi" ? { tuningHz: 432 } : {}), ...(tuning === "just" ? { customTuning: true } : {}),
      ...(image.sid ? { model: image.sid.model } : {}),
    },
    facts: {
      release, player: player.name, sids: player.sids, subtunes, speed, tuning, address: hex(start),
      patterns: module.patterns.length, instruments: module.instruments.length,
    },
  };
}

export const SIDWIZARD_PACKED: PackedFormat<SwPlayerMatch> = { id: "sidwizard-packed", name: "SID-Wizard", target: "sidwizard", recognise, decode };
