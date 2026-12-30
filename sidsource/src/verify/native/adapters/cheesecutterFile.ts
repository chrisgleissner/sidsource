// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The parts of a CheeseCutter 2.x song file that the native adapter needs. Read from the loader of the editor,
 * `Song.open` and `enum DatafileOffset` in `src/ct/base.d` (CheeseCutter v2.10 and its stereo branch; no code copied).
 * It is independent of the importer of SIDSource (V51).
 */

import { inflateSync } from "node:zlib";

const IMAGE = 0x10000;
/** `DatafileOffset.Subtunes`: image, 261 bytes of settings, four text fields, instrument names. */
const SUBTUNES_AT = IMAGE + 256 + 5 + 160 + 2048;
const ORDER_LIST_BYTES = 1024;
/** `ubyte[1024][3][32] subtunes`. */
const SLOTS = 32;
/** The editor writes 300,000 bytes. */
const MAX_INFLATED = 400_000;

export type CtFile = {
  image: Uint8Array;
  version: number;
  ntsc: boolean;
  /** Player calls per video frame. */
  multiplier: number;
  sidModels: string[];
  /** Order lists of a slot of the file. */
  orderList(slot: number, voice: number): Uint8Array;
  speed(slot: number): number;
  /** `Subtunes.numOf`: one past the last slot with an order list that is not empty. */
  usedSlots: number;
};

/** Returns a message when the bytes are not a readable CheeseCutter 2.x song. */
export function readCtFile(bytes: Uint8Array): CtFile | string {
  if (bytes.length > 1_000_000 || String.fromCharCode(...bytes.subarray(0, 3)) !== "CC2") return "not a CheeseCutter 2.x song file";
  let d: Uint8Array;
  try { d = inflateSync(bytes.subarray(3), { maxOutputLength: MAX_INFLATED }); } catch { return "the compressed song data is damaged"; }
  if (d.length < SUBTUNES_AT + SLOTS * 3 * ORDER_LIST_BYTES) return "the song data is truncated";
  let o = IMAGE;
  const version = d[o++]!, clock = d[o++]!, multiplier = d[o++]!, model = d[o++]!;
  o++; // filter preset of the emulation
  if (version < 6 || version === 128) return `song revision ${version} is not supported`;
  if (multiplier < 1 || multiplier > 15) return `the multiplier ${multiplier} is outside 1 to 15`;
  const speeds = d.slice(o, o + SLOTS);
  o += SLOTS;
  if (version > 10) o += 2; // row highlight of the editor
  const stereo = version > 128;
  const name = (value: number) => (value ? "8580" : "6581");
  const sidModels = stereo ? [name(model), name(d[o]!)] : [name(model)];
  const orderList = (slot: number, voice: number) => {
    const at = SUBTUNES_AT + (slot * 3 + voice) * ORDER_LIST_BYTES;
    return d.slice(at, at + ORDER_LIST_BYTES);
  };
  let usedSlots = 0;
  for (let slot = 0; slot < SLOTS; slot++) {
    for (let voice = 0; voice < 3; voice++) {
      const list = orderList(slot, voice);
      if (list[1] !== 0 || list[2] !== 0xf0 || list[3] !== 0) usedSlots = slot + 1;
    }
  }
  return { image: Uint8Array.from(d.subarray(0, IMAGE)), version, ntsc: clock !== 0, multiplier, sidModels, orderList, speed: (slot) => speeds[slot]!, usedSlots };
}
