// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * What the probe copies of V15 share. A reader builds such a copy from its own file: the same native bytes, with the
 * first subtune replaced by one that plays a single element. The music below is the same for every format.
 */

/** One row of a probe: a note in semitones above C-0, a gate-off, or nothing new. */
export type ProbeRow = number | "off" | undefined;

/** A low, a middle and a high note, each held and then released; the middle one longer. 62 rows fit every format. */
export const PROBE_ROWS: readonly ProbeRow[] = ([[12, 8], [48, 22], [78, 8]] as const).flatMap(([note, held]) =>
  [note, ...Array<ProbeRow>(held - 1).fill(undefined), "off", ...Array<ProbeRow>(7).fill(undefined)]);

/**
 * What a probed pattern follows: a held note of the start instrument, so that a pattern without a note of its own still
 * acts on a sound.
 */
export const INTRO_ROWS: readonly ProbeRow[] = [48, ...Array<ProbeRow>(7).fill(undefined)];

/** The envelope of an instrument that a probe writes itself: audible attack, decay, sustain and release. */
export const PROBE_AD = 0x29;
export const PROBE_SR = 0xa8;

/** The kind and number of an element id such as `wave table 3` or `instrument 2`. */
export function elementNumber(id: string): [string, number] {
  const at = id.lastIndexOf(" ");
  return [id.slice(0, at), Number(id.slice(at + 1))];
}
