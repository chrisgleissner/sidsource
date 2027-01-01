// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Proof that a decoded song is the packed one: the image is built again from the song, as greloc.c (GoatTracker 2,
// GPL-2.0-or-later) builds it, and compared with the file byte by byte. The values that the packer derives from the song and
// writes into the player code are computed from the decoded song here, not taken from the image.

import { GT, parseGoatTracker, type GtSong } from "../goattracker.js";
import { frequencyTable, packSections, type DecodedData, type PackOptions, type Sections } from "./goattrackerData.js";
import { verifyPlayer, type PlayerMatch, type PlayerTemplate } from "./playerTemplate.js";

const hex = (value: number): string => `$${value.toString(16).toUpperCase().padStart(4, "0")}`;

/** Every option of -I0 switched off: the packer then fixes no instrument parameter and counts at least one legato instrument. */
const unoptimised = (symbols: ReadonlyMap<string, number>): boolean =>
  ["NOEFFECTS", "NOPULSE", "NOFILTER", "NOWAVEDELAY", "NOWAVECMD", "NOVIB", "SIMPLEPULSE", "FIXEDPARAMS"].every((name) => symbols.get(name) !== 1);

/** The player parameters that greloc.c derives from the song. */
function songParameters(song: GtSong, data: DecodedData, multiplier: number, packedMultiplier: number, symbols: ReadonlyMap<string, number>): Map<string, number> {
  const used = song.instruments.slice(1, data.instruments + 1);
  let legato = used.filter((i) => i.gatetimer & 0x40).length;
  let nohr = used.filter((i) => !(i.gatetimer & 0x40) && i.gatetimer & 0x80).length;
  const normal = used.length - legato - nohr;
  const first = used[0]!;
  let fixed = used.every((i) => i.gatetimer === first.gatetimer && i.firstwave === first.firstwave && i.firstwave > 0 && i.firstwave < 0xfe);
  if (unoptimised(symbols)) {
    fixed = false;
    // A player with every feature in may also be one that its song needs in full: only one with legato code counts one.
    if (symbols.get("NUMLEGATOINSTR")) legato ||= 1;
  }
  if (packedMultiplier > 1) { fixed = false; legato++; nohr++; }
  const tempo = song.instruments[GT.MAX_INSTR - 1]!;
  return new Map([
    ["NUMHRINSTR", normal], ["NUMNOHRINSTR", nohr], ["NUMLEGATOINSTR", legato],
    ["FIRSTNOHRINSTR", normal + 1], ["FIRSTLEGATOINSTR", normal + nohr + 1],
    ["DEFAULTTEMPO", tempo.ad >= 2 && !tempo.ptr[GT.WTBL] ? tempo.ad - 1 : Math.max(1, multiplier * 6 - 1)],
    ["FIXEDPARAMS", fixed ? 1 : 0],
    ...(fixed ? [["FIRSTWAVEPARAM", first.firstwave], ["GATETIMERPARAM", first.gatetimer & 0x3f]] as const : []),
  ]);
}

export interface Rebuild {
  template: PlayerTemplate;
  match: PlayerMatch;
  sections: Sections;
  data: DecodedData;
  options: PackOptions;
  /** Speed multiplier that the tune plays at, and the one that the packer was given. */
  multiplier: number;
  packedMultiplier: number;
}

/** The first place where the image built from the decoded song differs from the file, or undefined. */
export function rebuildDifference(memory: Uint8Array, end: number, input: Rebuild): string | undefined {
  const { template, match, sections, data } = input;
  const song = parseGoatTracker(data.sng);
  const packed = packSections(data.sng, data.instruments, data.tableRows, input.options);
  const symbols = new Map(match.symbols);
  for (const [name, value] of songParameters(song, data, input.multiplier, input.packedMultiplier, match.symbols)) symbols.set(name, value);

  // The data behind the player, in the packer's order; `labels` are the addresses that the player code refers to.
  const bytes: number[] = [];
  const parts: Array<{ at: number; name: string }> = [];
  const labels = new Map<string, number>();
  const put = (name: string, values: ArrayLike<number>, label?: string): void => {
    parts.push({ at: bytes.length, name });
    if (label) labels.set(label, match.end + bytes.length);
    for (let i = 0; i < values.length; i++) bytes.push(values[i]!);
  };
  const first = match.symbols.get("FIRSTNOTE") ?? 0;
  const frequencies = frequencyTable(sections.tuning, first, memory, match, sections);
  put("the low bytes of the frequency table", frequencies.map((f) => f & 0xff), "mt_freqtbllo");
  put("the high bytes of the frequency table", frequencies.map((f) => f >> 8), "mt_freqtblhi");
  // The pointer tables are filled in when the positions of the order lists and patterns are known.
  const songTable = bytes.length;
  put("the low bytes of the song table", new Uint8Array(packed.songs.length), "mt_songtbllo");
  put("the high bytes of the song table", new Uint8Array(packed.songs.length), "mt_songtblhi");
  const patternTable = bytes.length;
  put("the low bytes of the pattern table", new Uint8Array(packed.patterns.length), "mt_patttbllo");
  put("the high bytes of the pattern table", new Uint8Array(packed.patterns.length), "mt_patttblhi");
  for (const [name, values] of Object.entries(packed.columns)) {
    if (match.symbols.has(name)) put(name, values, name);
  }
  put("the wave table", packed.left[GT.WTBL]!, "mt_wavetbl");
  put("the note table", packed.right[GT.WTBL]!, "mt_notetbl");
  for (const [table, left, right] of [[GT.PTBL, "mt_pulsetimetbl", "mt_pulsespdtbl"], [GT.FTBL, "mt_filttimetbl", "mt_filtspdtbl"]] as const) {
    put(left, packed.left[table]!, left);
    put(right, packed.right[table]!, right);
  }
  const speed = ["NOVIB", "NOFUNKTEMPO", "NOPORTAMENTO", "NOTONEPORTA"].some((name) => symbols.get(name) === 0) || packed.left[GT.STBL]!.length > 0;
  for (const [side, label] of [[packed.left[GT.STBL]!, "mt_speedlefttbl"], [packed.right[GT.STBL]!, "mt_speedrighttbl"]] as const) {
    if (speed) put("the zero in front of the speed table", [0]);
    put(label, side, label);
  }
  for (const [table, arrays] of [[songTable, packed.songs], [patternTable, packed.patterns]] as const) {
    arrays.forEach((array, i) => {
      const address = match.end + bytes.length;
      bytes[table + i] = address & 0xff;
      bytes[table + arrays.length + i] = address >> 8;
      put(`${table === songTable ? "order list" : "pattern"} ${i}`, array);
    });
  }

  const name = (i: number): string => parts.reduce((found, part) => (part.at <= i ? part.name : found), "");
  for (let i = 0; i < bytes.length; i++) {
    if (match.end + i >= end) return `the file ends at ${hex(end)}, inside ${name(i)}`;
    if (memory[match.end + i] !== bytes[i]) return `the byte at ${hex(match.end + i)} (${name(i)})`;
  }
  if (match.end + bytes.length !== sections.end) return `the data ends at ${hex(match.end + bytes.length)}, not at ${hex(sections.end)}`;
  // The player code, assembled with the parameters of the song and the addresses of the data just built.
  for (const [name, address] of labels) if (match.symbols.has(name)) symbols.set(name, address);
  const code = verifyPlayer(template, memory, match.start, end, symbols, match.end);
  return code === undefined ? undefined : `the byte at ${hex(code)} (player code)`;
}
