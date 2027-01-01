// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// An input of a command that takes a score or a SID file (verify, render, trace, analyze, compare, replica).

import type { CliIo } from "./cliCore.js";
import { loadScore, noteImport } from "./interchange/scoreInput.js";

/** `text` is the score of the file, absent for a SID file, which the command reads as it is. */
export async function tuneInput(io: CliIo, bytes: Uint8Array, file: string, song: number | undefined): Promise<{ text?: string; imported: boolean }> {
  const magic = Buffer.from(bytes.subarray(0, 4)).toString("latin1");
  // A file that is named .sid and is not one is left to the SID reader, which says what is wrong with it.
  if (magic === "PSID" || magic === "RSID" || /\.p?sid$/i.test(file)) return { imported: false };
  const { text, record } = await loadScore(bytes, file, {
    recording: '"sidsource reconstruct" recovers an approximate score from a SID file', ...(song === undefined ? {} : { song }),
  });
  noteImport(io, record);
  return { text, imported: record !== undefined };
}
