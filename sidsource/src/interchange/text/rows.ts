// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The order lists of a subtune played once: every pattern in its place, with the calls that each of its rows lasts.

import type { Pattern, Row, Subtune } from "../project/model.js";

export interface PlayedPattern { pattern: number; transpose: number; rows: Row[]; calls: number[]; start: number }
export interface PlayedVoice {
  plays: PlayedPattern[];
  /** Index into `plays` where the voice goes on after its last pattern; absent: it stops. */
  loop?: number;
}

/** Rows played before a song whose tempo never settles is given up. */
const MAX_ROWS = 400_000;

/**
 * The round of a song can have other row lengths in its second pass than in the first, when its end leaves another tempo than
 * its beginning. The second pass is then listed as well, and the voices go on from there.
 */
export function playRows(subtune: Subtune, patterns: ReadonlyMap<number, Pattern>, count: number): { voices: PlayedVoice[]; drift: boolean } {
  const once = playPasses(subtune, patterns, count, false);
  if (!once.drift) return once;
  const twice = playPasses(subtune, patterns, count, true);
  return twice.drift ? once : twice;
}

function playPasses(subtune: Subtune, patterns: ReadonlyMap<number, Pattern>, count: number, twice: boolean): { voices: PlayedVoice[]; drift: boolean } {
  const voices = subtune.channels.slice(0, count).map((channel, index) => {
    const plays: PlayedPattern[] = [], first: number[] = [];
    let transpose = 0;
    const play = (from: number): void => channel.order.slice(from).forEach((entry, k) => {
      first[from + k] = plays.length;
      transpose = entry.transpose ?? transpose;
      const rows = patterns.get(entry.pattern)?.rows ?? [];
      if (rows.length) for (let n = 0; n < entry.repeat; n++) plays.push({ pattern: entry.pattern, transpose, rows, calls: new Array(rows.length), start: 0 });
    });
    play(0);
    let loop = channel.loop && channel.loop.subtune === undefined ? first[channel.loop.entry] ?? 0 : undefined;
    // The transposition of the end goes on into the loop until an entry sets one: a round of its own when it differs.
    if (loop !== undefined && channel.order[channel.loop!.entry]?.transpose === undefined && plays[loop] && plays[loop]!.transpose !== transpose) {
      play(channel.loop!.entry);
      loop = first[channel.loop!.entry]!;
    }
    if (twice && loop !== undefined) {
      const round = plays.slice(loop);
      loop = plays.length;
      plays.push(...round.map((x) => ({ ...x, calls: new Array<number>(x.rows.length) })));
    }
    return { plays, loop, at: 0, row: 0, pass: 0, next: 0, took: -1, channel: index, tempo: subtune.tempo.cycle[0]! };
  });
  // The pair of row lengths that alternate; a negative tempo says which of them is next.
  let pair = [9, 6], drift = false;
  const active = voices.filter((v) => v.plays.length);
  for (let n = 0; n < MAX_ROWS && active.some((v) => v.pass < 2 && v.next < Infinity); n++) {
    const time = Math.min(...active.map((v) => v.next));
    const now = active.filter((v) => v.next === time);
    const command = (v: (typeof active)[number], voices: typeof active): void => {
      for (const c of v.plays[v.at]!.rows[v.row]!.commands) {
        if (c.kind !== "tempo") continue;
        if (c.cycle?.length === 2) pair = c.cycle;
        const tempo = c.cycle?.length === 1 ? c.cycle[0]! : -1 - (c.start ?? 0);
        for (const w of voices) if (c.scope === "all" || w === v) w.tempo = tempo;
      }
    };
    for (const v of now) command(v, active.filter((w) => w === v || !(w.took === time && w.channel > v.channel)));
    for (const v of now) {
      // A row takes its length in its second call, and sees the commands of the voices before it that begin a row there.
      for (const w of active) if (w.channel < v.channel && w.next === time + 1) { command(w, [v]); v.took = time + 1; }
      let calls = v.tempo;
      if (calls <= 0) { calls = pair[-1 - v.tempo]!; v.tempo = v.tempo === -1 ? -2 : -1; }
      const play = v.plays[v.at]!;
      if (play.calls[v.row] === undefined) { play.calls[v.row] = calls; if (!v.row) play.start = time; } else if (play.calls[v.row] !== calls) drift = true;
      v.next += calls;
      if (++v.row < play.rows.length) continue;
      v.row = 0;
      if (++v.at < v.plays.length) continue;
      v.pass++;
      if (v.loop === undefined) { v.next = Infinity; v.at = 0; } else v.at = v.loop;
    }
  }
  return { voices: voices.map(({ plays, loop }) => ({ plays, ...(loop === undefined ? {} : { loop }) })), drift };
}
