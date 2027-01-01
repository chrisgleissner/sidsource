// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// What a SID Factory II driver build looks like to the packer of the editor, and how that is measured from a driver file.
// The behaviour of the packer was read from SIDFactoryII/source/runtime/editor/packer/packer.cpp; no code is copied.
//
// A packed tune holds the driver from its code top to the first data address unchanged, except that the packer adds the
// relocation distance to every absolute operand outside $D000 to $DFFF and moves the zero page operands. The data follows
// without gaps: each column of each table up to the highest used row, the order list pointers, the sequence pointers, the
// order lists and the sequences. Operands that point into the data follow it to its new place.

import { createHash } from "node:crypto";
import { OPCODES_BY_BYTE, OpcodeAddressingMode as Mode, opcodeSize } from "6502-toolkit/opcodeInventory";
import { parseSf2, type Sf2Song } from "../sf2.js";

export interface DriverLayout {
  version: [major: number, minor: number, revision: number];
  name: string;
  type: number;
  codeSize: number;
  /** Bytes from the code top to the first data address: the code, its constants and its variables. */
  size: number;
  /** SHA-256 of the code with the operands that the packer moves set to zero. */
  sha256: string;
  /** The words of the driver common header block. */
  common: number[];
  tables: Array<{ type: number; id: number; textSize: number; name: string; layout: 0 | 1; flags: number; address: number; columns: number; rows: number; visible: number }>;
  music: { tracks: number; sequences: number; orderListSize: number; sequenceSize: number; orderPointersLow: number; orderPointersHigh: number; sequencePointersLow: number; sequencePointersHigh: number; orderList1: number; sequence0: number };
  /** Lowest zero page address of the code. */
  zeroPage: number;
  /** Code offsets of the absolute operands that point at or behind the first data address, with the address. */
  refs: Array<[offset: number, address: number]>;
}

const ZERO_PAGE: ReadonlySet<string> = new Set([Mode.Zp, Mode.ZpX, Mode.ZpY, Mode.IndX, Mode.IndY]);
const ABSOLUTE: ReadonlySet<string> = new Set([Mode.Abs, Mode.AbsX, Mode.AbsY, Mode.Ind]);

export interface Operand { at: number; kind: "zeroPage" | "absolute" | "immediate" | "other" }

/** The operands of the code, read instruction by instruction as the packer does. */
export function operands(code: Uint8Array): Operand[] {
  const out: Operand[] = [];
  for (let at = 0; at < code.length;) {
    const { mode } = OPCODES_BY_BYTE[code[at]!]!;
    const size = opcodeSize(mode);
    if (size > 1 && at + size <= code.length) out.push({ at: at + 1, kind: ZERO_PAGE.has(mode) ? "zeroPage" : ABSOLUTE.has(mode) && size === 3 ? "absolute" : mode === Mode.Imm ? "immediate" : "other" });
    at += size;
  }
  return out;
}

export function codeHash(code: Uint8Array): string {
  // Immediate values and I/O addresses stay: the packer does not change them, and a changed one changes the sound. Other
  // one-byte operands are left out: the code region holds variables of the player, which differ from file to file.
  const masked = Uint8Array.from(code);
  for (const { at, kind } of operands(code)) {
    if (kind === "zeroPage" || kind === "other") masked[at] = 0;
    else if (kind === "absolute" && !isIo(code[at]! | (code[at + 1]! << 8))) masked.fill(0, at, at + 2);
  }
  return createHash("sha256").update(masked).digest("hex");
}

export const isIo = (address: number): boolean => address >= 0xd000 && address <= 0xdfff;

/** The first address of the data of a song. */
export function dataStart(song: Sf2Song): number {
  const m = song.music;
  return Math.min(...song.tables.map((t) => t.address), m.orderListPointersLow, m.sequencePointersLow, m.orderList1);
}

/** The layout of the driver of an .sf2 file or a driver file. */
export function driverLayout(bytes: Uint8Array): DriverLayout {
  const song = parseSf2(bytes);
  const { driver, image, music } = song;
  const top = driver.codeTop, size = dataStart(song) - top;
  const code = image.slice(top, top + driver.codeSize);
  const word = (at: number): number => image[at]! | (image[at + 1]! << 8);
  // The header blocks as they are stored: what the parser does not keep.
  const common: number[] = [];
  const tables: DriverLayout["tables"] = [];
  for (let at = song.loadAddress + 2; image[at] !== 0xff; at += 2 + image[at + 1]!) {
    const id = image[at]!, q = at + 2, end = q + image[at + 1]!;
    if (id === 2) for (let p = q; p + 1 < end; p += 2) common.push(word(p));
    if (id !== 3) continue;
    for (let p = q; p < end && image[p] !== 0xff;) {
      let name = p + 3;
      while (image[name] !== 0) name++;
      const table = song.tables[tables.length]!;
      tables.push({
        type: image[p]!, id: image[p + 1]!, textSize: image[p + 2]!, name: table.name, layout: table.layout, flags: image[name + 2]!,
        address: table.address, columns: table.columns, rows: table.rows, visible: image[name + 12]!,
      });
      p = name + 13;
    }
  }
  let zeroPage = 0xff;
  const refs: DriverLayout["refs"] = [];
  for (const { at, kind } of operands(code)) {
    if (kind === "zeroPage") zeroPage = Math.min(zeroPage, code[at]!);
    const value = code[at]! | ((code[at + 1] ?? 0) << 8);
    if (kind === "absolute" && value >= top + size && !isIo(value)) refs.push([at, value]);
  }
  return {
    version: [driver.major, driver.minor, driver.revision], name: driver.name, type: driver.type, codeSize: driver.codeSize, size, sha256: codeHash(code),
    common, tables,
    music: {
      tracks: music.tracks, sequences: music.sequenceCount, orderListSize: music.orderListSize, sequenceSize: music.sequenceSize,
      orderPointersLow: music.orderListPointersLow, orderPointersHigh: music.orderListPointersHigh,
      sequencePointersLow: music.sequencePointersLow, sequencePointersHigh: music.sequencePointersHigh, orderList1: music.orderList1, sequence0: music.sequence0,
    },
    zeroPage, refs,
  };
}
