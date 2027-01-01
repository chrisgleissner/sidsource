// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Registry of the packed tunes that can be decoded into their editor's song. `convert`, `import` and `info` use it.

import { parseSidFile, songSpeed } from "../../sidFile.js";
import { GOATTRACKER_PACKED } from "./goattracker.js";
import { SID_FACTORY_PACKED } from "./sidFactory.js";
import { SIDWIZARD_PACKED } from "./sidwizard.js";
import { workBudget, PackedError, type DecodeOptions, type PackedFormat, type PackedImage, type PackedSong } from "./types.js";

export { PackedError, type DecodeOptions, type PackedFormat, type PackedImage, type PackedNote, type PackedSettings, type PackedSong } from "./types.js";

const PACKED_FORMATS: readonly PackedFormat<never>[] = [GOATTRACKER_PACKED, SIDWIZARD_PACKED, SID_FACTORY_PACKED] as unknown as PackedFormat<never>[];

/** The C64 image of a .sid or .prg file; undefined when the bytes are neither. */
export function packedImage(bytes: Uint8Array, kind: "sid" | "prg"): PackedImage | undefined {
  if (kind === "prg") return bytes.length > 2 ? { load: bytes[0]! | (bytes[1]! << 8), data: bytes.subarray(2) } : undefined;
  const file = parseSidFile(bytes);
  return {
    load: file.loadAddress, data: file.payload,
    sid: {
      init: file.initAddress || file.loadAddress, play: file.playAddress, songs: file.songs, startSong: file.startSong, speed: file.speed,
      name: file.name, author: file.author, released: file.released, clock: file.clock, model: file.sidModels[0],
      textBytes: [bytes.slice(0x16, 0x36), bytes.slice(0x36, 0x56), bytes.slice(0x56, 0x76)],
      cia: Array.from({ length: Math.min(256, file.songs) }, (_, song) => songSpeed(file, song + 1) === "CIA"),
    },
  };
}

export interface Recognised {
  format: PackedFormat<never>;
  decode(options?: DecodeOptions): PackedSong;
}

/** The format whose player the image holds. */
export function recognisePacked(image: PackedImage, budget = workBudget()): Recognised | undefined {
  for (const format of PACKED_FORMATS) {
    const match = format.recognise(image, budget);
    if (match !== undefined) return { format, decode: (options = {}) => format.decode(image, match, options, budget) };
  }
  return undefined;
}

export type PackedAttempt = { ok: true; format: PackedFormat<never>; song: PackedSong } | { ok: false; recognised: false; reason: string } | { ok: false; recognised: true; player: string; reason: string };

/** Decodes a .sid or .prg, or says why it cannot. */
export function decodePacked(bytes: Uint8Array, kind: "sid" | "prg", options: DecodeOptions = {}): PackedAttempt {
  const image = packedImage(bytes, kind);
  if (!image) return { ok: false, recognised: false, reason: "the file is too short" };
  let found: Recognised | undefined;
  try {
    found = recognisePacked(image);
    if (!found) return { ok: false, recognised: false, reason: "no packed tune of a supported editor was found" };
    return { ok: true, format: found.format, song: found.decode(options) };
  } catch (error) {
    if (!(error instanceof PackedError)) throw error;
    return found ? { ok: false, recognised: true, player: found.format.name, reason: error.message } : { ok: false, recognised: false, reason: error.message };
  }
}
