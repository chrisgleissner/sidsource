// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Table allocation for writers whose target has one table of a kind: the tables of a project are placed one after another,
// and every position in them is moved with them.

import { isDeepStrictEqual } from "../deepEqual.js";
import { InterchangeInputError } from "../errors.js";
import type { Table, TableEntry, TableKind, TableRef, TypedEntry } from "./model.js";

export interface Allocation {
  /** The entries of the one table that holds them all. */
  entries: TableEntry[];
  /** Position of each source table in it, by table id. */
  bases: Map<number, number>;
}

const moved = <E extends TypedEntry>(entry: E, base: number): E => {
  if (entry.kind === "jump") return { ...entry, jump: entry.jump + base };
  if ((entry.kind === "pulse" || entry.kind === "filter") && typeof entry.next === "number") return { ...entry, next: entry.next + base };
  return entry;
};

/**
 * The entry at `base` positions further on. The bytes of a raw entry hold positions of its source, so a raw entry that
 * jumps becomes its meaning when it moves.
 */
export function relocateEntry(entry: TableEntry, base: number): TableEntry {
  if (!base) return entry;
  if (entry.kind !== "raw") return moved(entry, base);
  const meaning = moved(entry.meaning, base);
  return meaning === entry.meaning ? entry : meaning;
}

/** True when the player does not run past the last entry. */
const closed = (entries: readonly TableEntry[]): boolean => {
  const last = entries[entries.length - 1];
  const meaning = last?.kind === "raw" ? last.meaning : last;
  return meaning?.kind === "jump" || meaning?.kind === "end" || ((meaning?.kind === "pulse" || meaning?.kind === "filter") && meaning.next !== undefined);
};

/**
 * Places the tables of one kind, in their order, into `capacity` entries. A table equal to one already placed shares its
 * place. A table that is followed by another and that the player would run past gets an end entry (speed tables are not
 * run through and get none).
 */
export function allocateTables(tables: readonly Table[], kind: TableKind, capacity: number): Allocation {
  const entries: TableEntry[] = [];
  const bases = new Map<number, number>();
  const placed: Table[] = [];
  for (const table of tables.filter((t) => t.kind === kind)) {
    const same = placed.find((t) => isDeepStrictEqual(t.entries, table.entries));
    if (same) { bases.set(table.id, bases.get(same.id)!); continue; }
    const previous = placed[placed.length - 1];
    if (previous && kind !== "speed" && !closed(previous.entries)) entries.push({ kind: "end" });
    const base = entries.length;
    bases.set(table.id, base);
    entries.push(...table.entries.map((e) => relocateEntry(e, base)));
    placed.push(table);
  }
  if (entries.length > capacity) throw new InterchangeInputError(`the ${kind} tables have ${entries.length} entries; the target holds ${capacity}`);
  return { entries, bases };
}

/** A reference into an allocation: the position moves with its table. */
export function allocatedRef(ref: TableRef, bases: ReadonlyMap<number, number>, table: number): TableRef {
  const base = bases.get(ref.table);
  return base === undefined ? ref : { ...ref, table, position: ref.position + base };
}
