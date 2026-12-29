// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The loss lines that `export`, `convert` and `import` print. --json and --report carry every loss in full.

import type { ParsedSidSource } from "../sidsource.js";
import { warningLosses, type ReportedLoss } from "./builtinFormats.js";
import { exportEvents } from "./events.js";
import { groupLosses, lossesFromText, type Loss } from "./loss.js";
import { findFormat } from "./registry.js";
import { planScore } from "./scorePlan.js";

export const MAX_LOSS_LINE = 100;

/** Shorter wording of messages that do not fit into a line. */
const SHORTER: Array<[RegExp, string]> = [
  [/^Tempo ramps are exported as one tempo change per beat.*/, "Tempo ramps become a tempo change per beat and per note start."],
  [/^ADSR envelopes, waveforms, pulse width.*/, "Sounds are not written: ADSR, waveforms, pulse width, ring, sync and filter."],
  [/^Some note starts or ends are not on a row of (\d+) rows per beat.*/, "Some notes move by up to one call to fit $1 rows per beat."],
  [/^GoatTracker moves the cutoff in steps of 8.*/, "Filter sweep speeds are rounded to steps of 8 per call."],
  [/^GoatTracker restarts the pulse table at every note.*/, "Pulse sweeps restart at every note."],
  [/^A vibrato of .* plays as .*\(GoatTracker.*/, "Vibrato depth and speed are rounded to what GoatTracker can play."],
  [/^A wavetable glide \(slide_to\) is exported.*/, "Wavetable glides move one semitone per call."],
  [/^Voice levels and chip volume changes are not exported.*/, "Voice levels and volume changes are not exported."],
  [/^Rows are whole multiples of the row length.*/, "Note starts and ends move to the nearest row."],
  [/^(\d+) wavetable step\(s\) switch the gate off.*/, "$1 wavetable steps cannot switch the gate off."],
  [/^(\d+) tempo changes cannot be stored.*/, "$1 tempo changes are not stored; the row grid keeps the timing."],
];

function fit(label: string, message: string): string {
  const text = SHORTER.reduce((all, [pattern, short]) => all.replace(pattern, short), message);
  const prefix = `  ${label.padEnd(6)} `;
  const room = MAX_LOSS_LINE - prefix.length;
  if (text.length <= room) return prefix + text;
  const sentence = /^.*?[^.]\.(?= |$)/.exec(text)?.[0];
  if (sentence !== undefined && sentence.length <= room) return prefix + sentence;
  const cut = text.slice(0, room - 2);
  return `${prefix}${cut.slice(0, cut.lastIndexOf(" ")).replace(/[,;:(]+$/, "")}...`;
}

/** What the user has to do with a written file that the file itself cannot say (GoatTracker player settings). */
function actions(loss: Loss): string[] {
  if (loss.stage !== "write") return [];
  const speed = loss.code === "timing.multispeed" ? /goattrk2 -S(\d+)/.exec(loss.message)?.[1] : undefined;
  if (speed !== undefined) return [`play with goattrk2 -S${speed} (or gt2reloc -S${speed}); import with --speed ${speed}`];
  const adsr = /goattrk2 -A([0-9A-F]{4})/.exec(loss.message)?.[1];
  return adsr !== undefined && adsr !== "0F00" ? [`play with goattrk2 -A${adsr}; import with --hard-restart-adsr ${adsr}`] : [];
}

/** One line per loss: lost, then approximate, then what the user must do. Other information is left out. */
export function lossLines(losses: readonly Loss[]): string[] {
  const rank = { lost: 0, approx: 1, info: 2 } as const;
  // One line per code: the plan and the exporter may both report the same one.
  const seen = new Set<string>();
  const lines = [...losses].sort((a, b) => rank[a.severity] - rank[b.severity]).flatMap((loss) => {
    if (loss.severity === "info" || seen.has(loss.code)) return [];
    seen.add(loss.code);
    const text = loss.message.split(" | ").find((part) => !/goattrk2 -[AS]/.test(part));
    return text === undefined ? [] : [fit(loss.severity, text)];
  });
  return [...lines, ...losses.flatMap(actions).map((text) => fit("info", text))];
}

/**
 * The losses of an export: what the target format cannot hold (the plan, as `convert` makes it) and what the exporter
 * reported. An exporter that reports dropped voices itself names them; the plan's ranking is then left out.
 */
export function exportLosses(
  doc: ParsedSidSource, format: string, song: number | undefined,
  reported: { losses: readonly ReportedLoss[]; warnings?: readonly ReportedLoss[] }, bend = false,
): Loss[] {
  const written = [...lossesFromText("write", reported.losses), ...warningLosses("write", reported.warnings ?? [])];
  const target = findFormat(format);
  if (!target) return groupLosses(written);
  const events = exportEvents(doc, song === undefined ? {} : { song });
  const plan = planScore(doc, target.caps, song === undefined ? {} : { song }, events).losses.filter((loss) =>
    !(loss.code === "voices.dropped" && written.some((w) => w.code.startsWith("voices."))) && !(bend && loss.code === "bend.dropped"));
  return groupLosses([...plan, ...written.filter((loss) => !(bend && loss.code === "bend.not-written"))]);
}
