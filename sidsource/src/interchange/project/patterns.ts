// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Splitting of patterns that are longer than the target holds, with the order lists that play them.

import { InterchangeInputError } from "../errors.js";
import type { Channel, OrderEntry, Pattern, TrackerProject } from "./model.js";

export interface SplitResult {
  project: TrackerProject;
  /** For each pattern that was split, the ids of its parts in playing order. The first keeps the id of the pattern. */
  parts: Map<number, number[]>;
}

/**
 * Splits every pattern of more than `maxRows` rows. An entry that plays a split pattern becomes one entry for each part and
 * each repetition; the transposition and the commands stay with the first. A loop still starts at the same music.
 */
export function splitPatterns(project: TrackerProject, maxRows: number): SplitResult {
  if (!(maxRows >= 1)) throw new InterchangeInputError("a pattern holds at least one row");
  const parts = new Map<number, number[]>();
  let next = project.patterns.reduce((highest, p) => Math.max(highest, p.id), -1) + 1;
  const patterns: Pattern[] = [], added: Pattern[] = [];
  for (const pattern of project.patterns) {
    if (pattern.rows.length <= maxRows) { patterns.push(pattern); continue; }
    const ids: number[] = [];
    for (let at = 0; at < pattern.rows.length; at += maxRows) {
      const { origin: _origin, ...rest } = pattern;
      const part = { ...rest, id: at ? next++ : pattern.id, rows: pattern.rows.slice(at, at + maxRows) };
      (at ? added : patterns).push(part);
      ids.push(part.id);
    }
    parts.set(pattern.id, ids);
  }
  if (!parts.size) return { project, parts };

  const channel = (source: Channel): Channel => {
    if (!source.order.some((e) => parts.has(e.pattern))) return source;
    const order: OrderEntry[] = [], starts: number[] = [];
    for (const entry of source.order) {
      starts.push(order.length);
      const ids = parts.get(entry.pattern);
      if (!ids) { order.push(entry); continue; }
      const sequence = Array.from({ length: entry.repeat }, () => ids).flat();
      sequence.forEach((pattern, i) => order.push(i ? { pattern, repeat: 1 } : { ...entry, pattern, repeat: 1 }));
    }
    starts.push(order.length);
    const { origin: _origin, ...rest } = source;
    const loop = source.loop;
    const entry = loop && loop.subtune === undefined ? source.order[loop.entry] : undefined;
    return {
      ...rest, order,
      loop: loop && loop.subtune === undefined ? { entry: starts[loop.entry]!, from: loop.from === "repeat" && entry && parts.has(entry.pattern) ? "pattern" : loop.from } : loop,
    };
  };
  return {
    project: { ...project, patterns: [...patterns, ...added], subtunes: project.subtunes.map((s) => ({ ...s, channels: s.channels.map(channel) })) },
    parts,
  };
}
