// A model of the GoatTracker 2 player, call by call, for the parts that an export plans: the wave table with its commands, the pulse
// table and the filter table (player.s, built with the optimisations that the editor and gt2reloc use by default).
import { FREQUENCIES } from "../packed/goattrackerData.js";

export type Row = [left: number, right: number];
/** A table program. A jump row (left 0xFF) names a row of the same program, counted from 1, or 0 to stop. */
export type Program = readonly Row[];
export const JUMP = 0xff, KEEP = 0x80;
export const frequencyOf = (note: number): number => FREQUENCIES[note & 0x7f] ?? 0;

export interface WaveState { program: Program | undefined; row: number; waited: number; wave: number; freq: number; note: number; ad: number; sr: number }

/** The next row after `row`, with the jump that the player follows at once. */
const following = (program: Program, row: number): number => {
  const next = program[row + 1];
  if (!next) return -1;
  if (next[0] !== JUMP) return row + 1;
  return next[1] - 1;
};

/** One call of the wave table. `tie` is a row with tone portamento 0: a call without a frequency plays the note. `speeds` are signed. */
export function waveCall(s: WaveState, tie = false): void {
  const row = s.program?.[s.row];
  if (!row || s.row < 0) { s.program = undefined; if (tie) s.freq = frequencyOf(s.note); return; }
  const [left, right] = row;
  if (left < 0x10 && s.waited < left) { s.waited++; if (tie) s.freq = frequencyOf(s.note); return; }
  s.waited = 0;
  if (left >= 0x10 && left < 0xf0) s.wave = left >= 0xe0 ? left - 0xe0 : left;
  const next = following(s.program!, s.row);
  if (next < 0) s.program = undefined;
  s.row = next;
  if (left >= 0xf0) {
    if (left === 0xf1) s.freq = (s.freq + right) & 0xffff;
    else if (left === 0xf2) s.freq = (s.freq - right) & 0xffff;
    else if (left === 0xf5) s.ad = right;
    else if (left === 0xf6) s.sr = right;
    else if (left === 0xf7) s.wave = right;
    return;
  }
  if (right === KEEP) { if (tie) s.freq = frequencyOf(s.note); return; }
  s.freq = frequencyOf(right > 0x80 ? right & 0x7f : (s.note + right) & 0x7f);
}

export interface PulseState { program: Program | undefined; row: number; left: number; width: number }

/** One call of the pulse table that the player does not skip. */
export function pulseCall(s: PulseState): void {
  const row = s.program?.[s.row];
  if (!row || s.row < 0) { s.program = undefined; return; }
  if (!s.left) {
    if (row[0] >= 0x80) { s.width = ((row[0] & 15) << 8) | row[1]; s.row = following(s.program!, s.row); if (s.row < 0) s.program = undefined; return; }
    s.left = row[0];
  }
  s.width = (s.width + (row[1] << 24 >> 24)) & 0xfff;
  if (--s.left === 0) { s.row = following(s.program!, s.row); if (s.row < 0) s.program = undefined; }
}

export interface FilterState { program: Program | undefined; row: number; left: number; cutoff: number; control: number; type: number }

/** One call of the filter table. The cutoff is the high register. */
export function filterCall(s: FilterState): void {
  const row = s.program?.[s.row];
  if (!row || s.row < 0) { s.program = undefined; return; }
  const go = (from: number) => { s.row = following(s.program!, from); if (s.row < 0) s.program = undefined; };
  if (!s.left) {
    if (row[0] >= 0x80) {
      s.type = row[0] & 0x70; s.control = row[1];
      const next = s.program![s.row + 1];
      if (next && next[0] === 0) { s.cutoff = next[1]; go(s.row + 1); } else go(s.row);
      return;
    }
    if (row[0] === 0) { s.cutoff = row[1]; go(s.row); return; }
    s.left = row[0];
  }
  s.cutoff = (s.cutoff + row[1]) & 0xff;
  if (--s.left === 0) go(s.row);
}
