// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The `project` and `binary` checks of `doc/conversion-guarantees.md`. `project` reads the source and the bytes that will
 * be written (V12) and classifies every source element. Within one format, elements are paired along their references,
 * so that renumbering is seen as such. Across formats only the elements with a rule below are classified.
 */

import type { InconclusiveReason, Status } from "../types.js";
import { readCheeseCutterProject } from "./cheesecutter.js";
import { readGoatTrackerProject } from "./goattracker.js";
import { ProjectReadError, type Element, type NeutralChannel, type Project, type ProjectFormat } from "./model.js";
import { readSf2Project } from "./sf2.js";
import { readSidWizardProject } from "./sidwizard.js";

export const PROJECT_READERS: Record<ProjectFormat, (bytes: Uint8Array) => Project> = {
  goattracker: readGoatTrackerProject,
  sidwizard: readSidWizardProject,
  cheesecutter: readCheeseCutterProject,
  sf2: readSf2Project,
};

export type Classification = "EXACT" | "EQUIVALENT" | "EXPANDED" | "APPROXIMATE" | "UNSUPPORTED" | "UNKNOWN";

export type ElementResult = { element: string; classification: Classification; candidate?: string };

export type Difference = ElementResult | { element: string; classification: "added"; reachable: boolean };

/**
 * V15: runs copies of both projects that play one unreached element and compares them by `musical`. Without a probe, or
 * when it is unavailable, the element is `UNKNOWN`.
 */
export type Probe = (request: {
  source: Uint8Array;
  candidate: Uint8Array;
  element: string;
  candidateElement?: string;
}) => "confirmed" | "different" | "unavailable";

export type ProjectResult = {
  status: Status;
  reason?: InconclusiveReason;
  message?: string;
  /** Number of source elements. */
  compared: number;
  /** Elements of each classification. */
  elements: Partial<Record<Classification, number>>;
  /** Every source element once (V10), in the order of the reader. */
  classifications: ElementResult[];
  counts?: Record<"subtunes" | "SIDs" | "instruments" | "patterns", { source: number; candidate: number }>;
  /** At most 100 of the `differenceCount` differences (V71). */
  differences: Difference[];
  differenceCount: number;
  /** Set when `differences` does not hold all of them. */
  differencesCut?: true;
};

export type ProjectInput = { format: ProjectFormat; bytes: Uint8Array };

const MAX_DIFFERENCES = 100;

const nothing = (status: Status, reason: InconclusiveReason, message: string): ProjectResult =>
  ({ status, reason, message, compared: 0, elements: {}, classifications: [], differences: [], differenceCount: 0 });

export function compareProject(source: ProjectInput, candidate: ProjectInput, options: { probe?: Probe } = {}): ProjectResult {
  let a: Project, b: Project;
  try {
    a = PROJECT_READERS[source.format](source.bytes);
    b = PROJECT_READERS[candidate.format](candidate.bytes);
  } catch (error) {
    if (!(error instanceof ProjectReadError)) throw error;
    return nothing("INCONCLUSIVE", error.reason, error.message);
  }
  const probe = (element: string, candidateElement?: string): Classification => {
    const answer = options.probe?.({ source: source.bytes, candidate: candidate.bytes, element, ...(candidateElement === undefined ? {} : { candidateElement }) });
    return answer === "confirmed" ? "EQUIVALENT" : answer === "different" ? "APPROXIMATE" : "UNKNOWN";
  };
  return compareModels(a, b, probe);
}

export function compareModels(a: Project, b: Project, probe: (element: string, candidateElement?: string) => Classification = () => "UNKNOWN"): ProjectResult {
  const { results, added } = a.format === b.format ? sameFormat(a, b, probe) : acrossFormats(a, b, probe);
  const elements: ProjectResult["elements"] = {};
  for (const r of results) elements[r.classification] = (elements[r.classification] ?? 0) + 1;
  const differences: Difference[] = [...results.filter((r) => r.classification !== "EXACT" && r.classification !== "EQUIVALENT"), ...added];
  const failed = results.some((r) => r.classification === "EXPANDED" || r.classification === "APPROXIMATE" || r.classification === "UNSUPPORTED")
    || added.some((d) => d.classification === "added" && d.reachable);
  const unexplained = a.unexplained.length + b.unexplained.length;
  const reason: InconclusiveReason | undefined = failed ? undefined
    : unexplained ? "unexplained-bytes" : !results.length ? "empty-comparison" : elements.UNKNOWN ? "unknown-element" : undefined;
  return {
    status: failed ? "FAIL" : reason ? "INCONCLUSIVE" : "PASS",
    ...(reason ? { reason } : {}),
    compared: results.length,
    elements,
    classifications: results,
    counts: {
      subtunes: { source: a.neutral.subtunes, candidate: b.neutral.subtunes },
      SIDs: { source: a.neutral.sids, candidate: b.neutral.sids },
      instruments: { source: a.neutral.instruments.length, candidate: b.neutral.instruments.length },
      patterns: { source: a.neutral.patterns, candidate: b.neutral.patterns },
    },
    differences: differences.slice(0, MAX_DIFFERENCES),
    differenceCount: differences.length,
    ...(differences.length > MAX_DIFFERENCES ? { differencesCut: true as const } : {}),
  };
}

type Outcome = { results: ElementResult[]; added: Difference[] };

/** Value and reference positions, without the identities of the targets. */
const valueKey = (e: Element): string => JSON.stringify([e.kind, e.value, e.refs.map((r) => r.at)]);

function signatures(project: Project): (e: Element) => string {
  const byId = new Map(project.elements.map((e) => [e.id, e]));
  const memo = new Map<string, string>();
  const signature = (e: Element, depth: number): string => {
    const key = `${depth} ${e.id}`;
    let out = memo.get(key);
    if (out === undefined) {
      out = valueKey(e) + (depth ? e.refs.map((r) => { const t = byId.get(r.to); return t ? signature(t, depth - 1) : ""; }).join("|") : "");
      memo.set(key, out);
    }
    return out;
  };
  return (e) => signature(e, 3);
}

function sameFormat(a: Project, b: Project, probe: (element: string, candidateElement?: string) => Classification): Outcome {
  const sources = new Map(a.elements.map((e) => [e.id, e])), targets = new Map(b.elements.map((e) => [e.id, e]));
  /** Source element to its partners, and the reverse. */
  const partners = new Map<string, Set<string>>(), owners = new Map<string, Set<string>>();
  const queue: [string, string][] = [];
  const pair = (from: string, to: string): void => {
    const x = sources.get(from), y = targets.get(to);
    if (!x || !y || x.kind !== y.kind || partners.get(from)?.has(to)) return;
    if (!partners.has(from)) partners.set(from, new Set());
    if (!owners.has(to)) owners.set(to, new Set());
    partners.get(from)!.add(to);
    owners.get(to)!.add(from);
    queue.push([from, to]);
  };
  const follow = (): void => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const x = sources.get(next[0])!, y = targets.get(next[1])!;
      if (x.refs.length === y.refs.length) x.refs.forEach((r, i) => pair(r.to, y.refs[i]!.to));
    }
  };

  // Playback reaches both projects from the elements with a fixed place; references pair the rest.
  for (const e of a.elements) {
    if (e.numbered) pair(e.id, e.id);
    if (e.reachable && !e.refs.length && targets.has(e.id) && (e.kind === "text" || e.kind === "setting" || e.kind === "version" || e.kind === "subtunes" || e.kind === "sids" || e.kind === "tempo" || e.kind === "driver")) pair(e.id, e.id);
    if (e.kind === "orderlist" || (e.kind === "tempo" && e.refs.length)) pair(e.id, e.id);
  }
  follow();
  // What no order list leads to: the same identity and content, then the same content, then the same identity.
  const sourceSignature = signatures(a), targetSignature = signatures(b);
  const free = new Map<string, Element[]>();
  for (const e of b.elements) {
    if (e.numbered) continue;
    const key = targetSignature(e);
    if (!free.has(key)) free.set(key, []);
    free.get(key)!.push(e);
  }
  const passes: ((e: Element) => string | undefined)[] = [
    (e) => { const t = targets.get(e.id); return t && !t.numbered && !owners.has(t.id) && targetSignature(t) === sourceSignature(e) ? t.id : undefined; },
    (e) => free.get(sourceSignature(e))?.find((t) => !owners.has(t.id))?.id,
    (e) => (targets.has(e.id) && !targets.get(e.id)!.numbered && !owners.has(e.id) ? e.id : undefined),
  ];
  for (const pass of passes) {
    for (const e of a.elements) {
      if (partners.has(e.id) || e.numbered) continue;
      const found = pass(e);
      if (found === undefined) continue;
      pair(e.id, found);
      follow();
    }
  }

  const results = a.elements.map((e): ElementResult => {
    const found = [...(partners.get(e.id) ?? [])];
    const first = found[0];
    if (first === undefined) return { element: e.id, classification: "UNSUPPORTED" };
    const result = (classification: Classification): ElementResult => ({ element: e.id, classification, candidate: found.join(", ") });
    // The player selects it by number, so another number is another meaning.
    if ((e.numbered && (found.length > 1 || first !== e.id)) || found.some((id) => valueKey(targets.get(id)!) !== valueKey(e))) {
      return result(e.kind === "version" ? "UNKNOWN" : "APPROXIMATE");
    }
    // A shared element that became copies, or two elements that became one.
    if (found.length > 1 || owners.get(first)!.size > 1) return result("EXPANDED");
    const other = targets.get(first)!;
    const same = first === e.id && e.raw === other.raw && e.refs.every((r, i) => r.to === other.refs[i]!.to);
    if (same) return result("EXACT");
    return result(e.reachable ? "EQUIVALENT" : probe(e.id, first));
  });
  const added = b.elements.filter((e) => !owners.has(e.id) || (e.numbered && !owners.get(e.id)!.has(e.id)))
    .map((e): Difference => ({ element: e.id, classification: "added", reachable: e.reachable }));
  return { results, added };
}

/** A rule of one format pair for one source element; `undefined` leaves the element to the common rules. */
export type PairRule = (element: Element, source: Project, candidate: Project) => Classification | undefined;

/** Rules that hold for one pair of formats, such as an encoding of the source that the target player reads differently. */
export const PAIR_RULES: Partial<Record<`${ProjectFormat}>${ProjectFormat}`, PairRule>> = {};

/**
 * Across formats, titles, authors, the counts, the order structure, the notes and instrument names are compared as data.
 * Order structure and notes are only ever confirmed: two formats may spell the same music in other ways. Instruments and
 * patterns are played by probe (V17), and what only they refer to follows from them.
 */
function acrossFormats(a: Project, b: Project, probe: (element: string, candidateElement?: string) => Classification): Outcome {
  const results: ElementResult[] = [];
  const reachable = new Map(a.elements.map((e) => [e.id, e.reachable]));
  const rule = PAIR_RULES[`${a.format}>${b.format}`];
  const report = (element: string, classification: Classification, candidate?: string): void => {
    results.push({ element, classification, ...(candidate === undefined ? {} : { candidate }) });
  };
  const s = a.neutral, t = b.neutral;

  const textRule = (from: string | undefined, to: string | undefined): Classification => {
    const x = (from ?? "").trim(), y = (to ?? "").trim();
    if (from !== undefined && from === to) return "EXACT";
    if (x === y) return "EQUIVALENT";
    return y ? "APPROXIMATE" : "UNSUPPORTED";
  };
  for (const field of ["title", "author", "copyright"] as const) {
    if (s[field] !== undefined) report(field, textRule(s[field], t[field]));
  }
  const count = (element: string, from: number, to: number, more: Classification, fewer: Classification = "UNSUPPORTED") =>
    report(element, from === to ? "EQUIVALENT" : to < from ? fewer : more);
  count("subtune count", s.subtunes, t.subtunes, "APPROXIMATE");
  count("SID count", s.sids, t.sids, "APPROXIMATE");
  count("instrument count", s.instruments.length, t.instruments.length, "UNKNOWN");
  count("pattern count", s.patterns, t.patterns, "UNKNOWN", "UNKNOWN");

  const find = (channel: NeutralChannel) => t.channels.find((c) => c.subtune === channel.subtune && c.voice === channel.voice);
  /** The order list with patterns numbered by first use, so that only repetition and sharing count. */
  const structure = (channels: NeutralChannel[]) => {
    const numbers = new Map<string, number>();
    return channels.map((c) => JSON.stringify([c.order.map((e) => {
      if (!numbers.has(e.pattern)) numbers.set(e.pattern, numbers.size);
      return [numbers.get(e.pattern), e.transpose];
    }), c.loop]));
  };
  const pairs = s.channels.map((channel) => ({ channel, other: find(channel) }));
  const sourceStructure = structure(s.channels);
  const targetStructure = structure(pairs.map((p) => p.other ?? { ...p.channel, order: [] }));
  for (const [i, { channel, other }] of pairs.entries()) {
    const name = `${channel.subtune}.${channel.voice}`;
    report(channel.orderId, !other ? "UNSUPPORTED" : sourceStructure[i] === targetStructure[i] ? "EQUIVALENT" : "UNKNOWN", other?.orderId);
    report(`notes ${name}`, !other ? "UNSUPPORTED" : JSON.stringify(channel.notes) === JSON.stringify(other.notes) ? "EQUIVALENT" : "UNKNOWN", other?.orderId);
  }

  for (const [i, instrument] of s.instruments.entries()) {
    const name = instrument.name?.trim();
    if (!name) continue;
    const found = t.instruments[i]?.name?.trim() === name ? t.instruments[i] : t.instruments.find((o) => o.name?.trim() === name);
    const cut = found ?? t.instruments.find((o) => o.name?.trim() && name.startsWith(o.name.trim()));
    let classification: Classification = found ? "EQUIVALENT" : cut ? "APPROXIMATE" : "UNSUPPORTED";
    // Across formats a probe only confirms (V17).
    if (classification === "EQUIVALENT" && !reachable.get(instrument.id) && probe(instrument.id, found!.id) !== "EQUIVALENT") classification = "UNKNOWN";
    report(`name of ${instrument.id}`, classification, cut?.id);
  }

  const played = probedElements(a, b, probe);
  // Every other source element has no rule yet.
  const done = new Set(results.map((r) => r.element));
  for (const element of a.elements) {
    const own = rule?.(element, a, b);
    if (own !== undefined) {
      const at = results.findIndex((r) => r.element === element.id);
      if (at >= 0) results.splice(at, 1);
      report(element.id, own === "EQUIVALENT" && !element.reachable ? probe(element.id) : own);
    } else if (!done.has(element.id)) {
      const found = played.get(element.id);
      // The version only says how the reader takes the other bytes; it is no element of the music.
      report(element.id, found !== undefined || element.kind === "version" ? "EQUIVALENT" : "UNKNOWN", found || undefined);
    }
  }
  // The probes play at the tempo of the first subtune. A source without tempo values starts every subtune alike, so
  // another start tempo of a later subtune of the output is a difference.
  const tempos = b.elements.filter((e) => e.kind === "tempo" && /subtune (tempo )?\d+$/.test(e.id));
  const added = a.elements.some((e) => e.kind === "tempo") ? [] : tempos
    .filter((e) => JSON.stringify(e.value) !== JSON.stringify(tempos[0]!.value))
    .map((e): Difference => ({ element: e.id, classification: "added", reachable: true }));
  return { results, added };
}

/**
 * V17: the source elements that a probe confirmed, with their partners. An instrument is paired by its name and else by
 * its position, a pattern with what the output plays at the same places of the order lists and else by its position. A
 * probe that does not confirm the pair proves nothing about the pairing, so the element stays `UNKNOWN`. Tables and
 * chords are confirmed when everything that refers to them is.
 */
function probedElements(a: Project, b: Project, probe: (element: string, candidateElement?: string) => Classification): Map<string, string> {
  const confirmed = new Map<string, string>();
  const ofKind = (project: Project, kind: Element["kind"]) => project.elements.filter((e) => e.kind === kind);
  const names = new Map(b.neutral.instruments.map((i) => [i.id, i.name?.trim()]));

  const places = new Map<string, Set<string>>();
  for (const channel of a.neutral.channels) {
    const other = b.neutral.channels.find((c) => c.subtune === channel.subtune && c.voice === channel.voice);
    if (!other || other.order.length !== channel.order.length) continue;
    for (const [i, { pattern }] of channel.order.entries()) {
      if (!places.has(pattern)) places.set(pattern, new Set());
      places.get(pattern)!.add(other.order[i]!.pattern);
    }
  }

  const ask = (element: string, partners: string[]) => {
    if (partners.length && partners.every((partner) => probe(element, partner) === "EQUIVALENT")) confirmed.set(element, partners.join(", "));
  };
  const instruments = ofKind(b, "instrument");
  for (const [i, instrument] of ofKind(a, "instrument").entries()) {
    const name = a.neutral.instruments.find((o) => o.id === instrument.id)?.name?.trim();
    const named = name ? instruments.filter((o) => names.get(o.id) === name) : [];
    const partner = named.find((o) => o === instruments[i]) ?? named[0] ?? instruments[i];
    ask(instrument.id, partner ? [partner.id] : []);
  }
  const patterns = ofKind(b, "pattern");
  for (const [i, pattern] of ofKind(a, "pattern").entries()) {
    const partners = places.get(pattern.id);
    ask(pattern.id, partners ? [...partners] : patterns[i] ? [patterns[i]!.id] : []);
  }

  const referrers = new Map<string, Element[]>();
  for (const e of a.elements) {
    for (const { to } of e.refs) {
      if (to === e.id) continue;
      if (!referrers.has(to)) referrers.set(to, []);
      referrers.get(to)!.push(e);
    }
  }
  const tables = a.elements.filter((e) => e.kind === "table" || e.kind === "chord");
  for (let changed = true; changed;) {
    changed = false;
    for (const table of tables) {
      const users = referrers.get(table.id);
      if (confirmed.has(table.id) || !users?.every((u) => confirmed.has(u.id))) continue;
      confirmed.set(table.id, "");
      changed = true;
    }
  }
  return confirmed;
}

export type BinaryResult = {
  status: Status;
  reason?: InconclusiveReason;
  message?: string;
  /** Length of the source in bytes. */
  compared: number;
  /** The first byte that differs; a value is absent beyond the end of that file. */
  firstDifference?: { offset: number; expected?: number; observed?: number };
};

/** `binary`: converting the output back to the source format, with default options, gives the source bytes. */
export async function compareBinary(
  source: ProjectInput,
  output: Uint8Array,
  convert: (output: Uint8Array, format: ProjectFormat) => Uint8Array | Promise<Uint8Array>,
): Promise<BinaryResult> {
  if (!source.bytes.length) return { status: "INCONCLUSIVE", reason: "empty-comparison", compared: 0 };
  let back: Uint8Array;
  try {
    back = await convert(output, source.format);
  } catch (error) {
    return { status: "INCONCLUSIVE", reason: "player-failed", message: `the conversion back failed: ${(error as Error).message}`, compared: 0 };
  }
  const length = Math.max(source.bytes.length, back.length);
  for (let offset = 0; offset < length; offset++) {
    const expected = source.bytes[offset], observed = back[offset];
    if (expected === observed) continue;
    return {
      status: "FAIL", compared: source.bytes.length,
      firstDifference: { offset, ...(expected === undefined ? {} : { expected }), ...(observed === undefined ? {} : { observed }) },
    };
  }
  return { status: "PASS", compared: source.bytes.length };
}
