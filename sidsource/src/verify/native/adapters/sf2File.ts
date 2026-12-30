// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The parts of a SID Factory II song file that the native adapter needs, read from the editor's sources (SIDFactoryII
 * `source/runtime/editor`; no code copied): the header blocks from `driver/driver_info.cpp`, the auxiliary data from
 * `auxilarydata/auxilary_data.cpp`, `auxilary_data_songs.cpp` and `auxilary_data_hardware_preferences.cpp`. It is
 * independent of the importer of SIDSource (V51).
 */

/** `AuxilaryDataPointerAddress` in `driver_info.h`. */
const AUX_POINTER = 0x0ffb;
const AUX = { end: 0, hardware: 2, songs: 5 };

export type Sf2File = {
  /** 64 KiB, zero outside the file. */
  image: Uint8Array;
  version: string;
  name: string;
  codeTop: number;
  init: number;
  update: number;
  tracks: number;
  orderPointersLow: number;
  orderPointersHigh: number;
  orderListSize: number;
  orderList1: number;
  songs: number;
  /** Undefined when the header defines no instrument table (table 1). */
  instruments: { address: number; columns: number; rows: number; columnMajor: boolean } | undefined;
  /** Undefined when the file has no hardware preferences. */
  hardware: { model: "6581" | "8580"; ntsc: boolean } | undefined;
};

/** Returns a message when the bytes are not a readable SID Factory II song. */
export function readSf2File(bytes: Uint8Array): Sf2File | string {
  const load = (bytes[0] ?? 0) | ((bytes[1] ?? 0) << 8);
  const end = load + bytes.length - 2;
  if (bytes.length < 8 || end > 0x10000) return "not a SID Factory II song file";
  const image = new Uint8Array(0x10000);
  image.set(bytes.subarray(2), load);
  const word = (at: number): number => image[at & 0xffff]! | (image[(at + 1) & 0xffff]! << 8);
  if (word(load) !== 0x1337) return "not a SID Factory II song: the file id is missing";

  const blocks = new Map<number, { at: number; size: number }>();
  for (let at = load + 2; ;) {
    if (at >= end) return "the header blocks run past the end of the file";
    const id = image[at]!;
    if (id === 0xff) break;
    const size = image[at + 1]!;
    if (blocks.has(id) || at + 2 + size > end) return `header block ${id} is damaged`;
    blocks.set(id, { at: at + 2, size });
    at += 2 + size;
  }
  const descriptor = blocks.get(1), common = blocks.get(2), music = blocks.get(5);
  if (!descriptor || !common || !music || descriptor.size < 10 || common.size < 6 || music.size < 18) return "a required header block is missing or too short";
  // Descriptor: type, size, name (zero-terminated), code top, code size, major, minor and an optional revision.
  let a = descriptor.at + 3;
  const limit = descriptor.at + descriptor.size;
  let name = "";
  while (a < limit && image[a] !== 0) name += String.fromCharCode(image[a++]!);
  if (a + 7 > limit) return "the descriptor block is damaged";
  const codeTop = word(a + 1);
  const two = (value: number) => String(value).padStart(2, "0");
  const version = `${image[a + 5]!}.${two(image[a + 6]!)}.${two(a + 7 < limit ? image[a + 7]! : 0)}`;

  // Table definitions: type, id, size, zero-terminated name, layout, 4 bytes, address, columns, rows.
  let instruments: Sf2File["instruments"];
  const tables = blocks.get(3);
  for (let at = tables?.at ?? 0, stop = at + (tables?.size ?? 0); at < stop && image[at] !== 0xff;) {
    let b = at + 3;
    while (b < stop && image[b] !== 0) b++;
    if (b + 12 > stop) return "the table definitions are damaged";
    b++;
    if (image[at + 1] === 1) instruments = { columnMajor: image[b] === 1, address: word(b + 5), columns: word(b + 7), rows: word(b + 9) };
    at = b + 12;
  }

  let songs = 1;
  let hardware: Sf2File["hardware"];
  const aux = load <= AUX_POINTER && end >= AUX_POINTER + 2 ? word(AUX_POINTER) : 0;
  if (aux !== 0) {
    // Entries of type, version, data size and data, up to the end entry.
    for (let at = aux, guard = 0; ; guard++) {
      if (guard > 16 || at >= end) return "the auxiliary data has no end";
      const type = image[at]!;
      if (type === AUX.end) break;
      const size = word(at + 3);
      if (at + 5 + size > end) return "an auxiliary data entry runs past the end of the file";
      if (type === AUX.songs && size >= 2) songs = image[at + 5]!;
      if (type === AUX.hardware && size >= 2) hardware = { model: image[at + 5] === 0 ? "6581" : "8580", ntsc: image[at + 6] === 1 };
      at += 5 + size;
    }
  }
  const file: Sf2File = {
    image, version, name, codeTop, init: word(common.at), update: word(common.at + 4),
    tracks: image[music.at]!, orderPointersLow: word(music.at + 1), orderPointersHigh: word(music.at + 3),
    orderListSize: word(music.at + 10), orderList1: word(music.at + 12), songs, instruments, hardware,
  };
  if (songs < 1 || file.orderList1 + songs * file.tracks * file.orderListSize > 0x10000) return "the order lists of the songs do not fit in memory";
  return file;
}
