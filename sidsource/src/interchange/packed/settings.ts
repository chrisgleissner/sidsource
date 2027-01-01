// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The settings of a decoded tune: what a score takes of them, and what each kind of output loses.

import type { PackedNote, PackedSettings } from "./types.js";

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** The speed multiplier a score is imported with. */
export const scoreSpeed = (settings: PackedSettings): number => Math.min(4, Math.max(1, settings.speed));

export const speedNote = (settings: PackedSettings): PackedNote | undefined => (scoreSpeed(settings) === settings.speed ? undefined
  : { severity: "approx", code: "unpack.speed", message: `The tune is played at speed multiplier ${settings.speed}; it is converted as ${scoreSpeed(settings)}.` });

/**
 * Adds `tuning.registers` to a score when its own note pitches are not the file's: another tuning, or an NTSC tune, which
 * GoatTracker plays with the same register values as a PAL one.
 */
export function tunedScore(yaml: string, settings: PackedSettings, mode: string): string {
  // A decoder that does not read the pitch table gives none; it reports what that loses.
  if (!settings.pitches.values.length || (settings.tuningHz === undefined && !settings.customTuning && mode !== "NTSC")) return yaml;
  const { first, values } = settings.pitches;
  const rows = values.slice(0, 96 - first).map((value, i) => `    "${NOTE_NAMES[(first + i) % 12]}${Math.floor((first + i) / 12)}": ${value}`);
  return `${yaml.replace(/\n*$/, "")}\ntuning:\n  registers:\n${rows.join("\n")}\n`;
}

/** What an output cannot store of the settings; `kind` is the kind of the target format. */
export function settingNotes(settings: PackedSettings, target: { id: string; kind: string }): PackedNote[] {
  const notes: PackedNote[] = [];
  const add = (code: string, message: string): void => { notes.push({ severity: "approx", code, message }); };
  // A score, and what is compiled or rendered from it, holds speed, hard restart, clock and pitches.
  const score = ["score", "program", "audio", "trace"].includes(target.kind);
  const start = (value: string): string => `start GoatTracker or gt2reloc with ${value}.`;
  const adsr = settings.hardRestartAdsr.toString(16).toUpperCase().padStart(4, "0");
  if (target.kind === "tracker") {
    if (settings.speed !== 1) add("unpack.player-speed", `Speed is not stored: ${start(`-S${settings.speed}`)}`);
    if (settings.hardRestartAdsr !== 0x0f00) add("unpack.hard-restart", `Hard restart ADSR is not stored: ${start(`-A${adsr}`)}`);
    if (settings.clock === "NTSC") add("unpack.clock", "NTSC timing is not stored: start goattrk2 with -N.");
  }
  if (!score) {
    if (settings.tuningHz !== undefined) add("unpack.pitch", `Pitch is not stored: ${start(`-G${settings.tuningHz}`)}`);
    if (settings.customTuning) add("unpack.pitch", "The tune's own frequency table is not stored; standard pitches are used.");
  }
  if (settings.alternative) add("unpack.alternative-player", `The player writes AD before SR (GoatTracker's choice for -A${adsr}); not kept.`);
  if (settings.buffered) add("unpack.buffered-writes", "The player buffers SID writes (gt2reloc -B1); not kept in the output.");
  const off = [settings.pulseOptimization ? [] : ["-O0"], settings.realtimeOptimization ? [] : ["-R0"]].flat().join(" ");
  if (score) {
    // A score plays its sweeps and slides in every call, as a player with -O0 and -R0 does.
    const rests = [settings.pulseOptimization ? ["pulse sweeps (-O1)"] : [], settings.realtimeOptimization ? ["slides and vibrato (-R1)"] : []].flat().join(", ");
    if (rests) add("unpack.player-optimization", `The player rests ${rests} for one call of each row; the score does not.`);
  } else if (off) add("unpack.player-optimization", `Not stored: start GoatTracker or gt2reloc with ${off}.`);
  if (settings.olderPlayer) add("unpack.write-order", "Older GoatTracker player: its register write order is not kept.");
  return notes;
}

/** What an output cannot store of the settings of a SID-Wizard tune; its module holds speed and hard restart itself. */
export function moduleSettingNotes(settings: PackedSettings, kind: string): PackedNote[] {
  if (["score", "program", "audio", "trace"].includes(kind) || (settings.tuningHz === undefined && !settings.customTuning)) return [];
  return [{ severity: "approx", code: "unpack.pitch", message: "The tune's own frequency table is not stored; the module's tuning setting of SID-Maker is not written." }];
}
