// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Neutral project elements of section 3 of `doc/conversion-guarantees.md`. A reader turns the bytes of one project file
 * into elements that keep their native values. Every number that names another element (a pattern in an order list, an
 * instrument on a note, a table row in an instrument) is replaced by a reference, so that renumbering and sharing are
 * comparable. Readers import no SIDSource importer, exporter or tracker parser.
 */

export type ProjectFormat = "goattracker" | "sidwizard" | "cheesecutter" | "sf2";

export type ElementKind =
  | "text" | "version" | "setting" | "subtunes" | "sids" | "orderlist" | "pattern" | "instrument"
  | "table" | "chord" | "tempo" | "driver";

/** `at` is the position inside the target, for example the row of a table program. */
export type Ref = { to: string; at: number };

export type Element = {
  /** The native identity, such as `pattern 3`. */
  id: string;
  kind: ElementKind;
  /** The native value. A reference is written as `"@"`; `refs` holds the targets in the order of appearance. */
  value: unknown;
  refs: Ref[];
  /** Whether playback of some subtune can reach the element. */
  reachable: boolean;
  /** Set when the player also selects the element by its number, without a reference: it pairs by `id` only. */
  numbered?: boolean;
  /** Set when different encodings have this value: equal `value` with another `raw` is `EQUIVALENT`, not `EXACT`. */
  raw?: string;
};

/** A byte range of the file, or of its inflated content for a compressed format. */
export type Range = { offset: number; length: number };

/** One channel of one subtune in the terms that two formats share. */
export type NeutralChannel = {
  subtune: number;
  voice: number;
  orderId: string;
  /** Patterns in playing order, with the transposition in semitones. */
  order: { pattern: string; transpose: number }[];
  /** Index into `order` at which the channel continues after its end; absent when it stops or the format encodes it otherwise. */
  loop?: number;
  /** Pitches of one pass over `order`, in semitones above C-0, transposition applied. */
  notes: number[];
};

/** A text field is absent when the format has no place for it. */
export type Neutral = {
  title?: string;
  author?: string;
  copyright?: string;
  subtunes: number;
  sids: number;
  instruments: { id: string; name?: string }[];
  patterns: number;
  channels: NeutralChannel[];
};

export type Project = {
  format: ProjectFormat;
  elements: Element[];
  neutral: Neutral;
  /** Bytes that belong to no element, structural field or padding (V13). */
  unexplained: Range[];
  /** Bytes that the format declares as ignored. */
  padding: Range[];
  /**
   * A copy of the file whose first subtune plays the element of this id (V15), or nothing when the reader cannot build
   * one.
   */
  probe?: (id: string) => Uint8Array | undefined;
};

export class ProjectReadError extends Error {
  constructor(readonly reason: "no-adapter" | "unexplained-bytes", message: string) {
    super(message);
  }
}

export const broken = (what = "the file ends inside a structure or contradicts itself"): never => {
  throw new ProjectReadError("unexplained-bytes", what);
};

export const hex = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex");

/** A zero-terminated or full-width text field. */
export const text = (bytes: Uint8Array): string => {
  const end = bytes.indexOf(0);
  return String.fromCharCode(...(end < 0 ? bytes : bytes.subarray(0, end)));
};

/** Records which bytes of a file a reader has explained. Reading out of range is a damaged file. */
export class ByteMap {
  private readonly claimed: Uint8Array;
  private readonly ignored: Uint8Array;
  pos = 0;

  constructor(readonly bytes: Uint8Array) {
    this.claimed = new Uint8Array(bytes.length);
    this.ignored = new Uint8Array(bytes.length);
  }

  /** Claims `length` bytes at `offset` and returns them. */
  at(offset: number, length: number): Uint8Array {
    if (offset < 0 || length < 0 || offset + length > this.bytes.length) broken();
    this.claimed.fill(1, offset, offset + length);
    return this.bytes.subarray(offset, offset + length);
  }

  take(length: number): Uint8Array {
    const out = this.at(this.pos, length);
    this.pos += length;
    return out;
  }

  u8(): number {
    return this.take(1)[0]!;
  }

  pad(offset: number, length: number): void {
    const end = Math.min(this.bytes.length, offset + length);
    if (end > offset) this.ignored.fill(1, offset, end);
  }

  isClaimed(offset: number): boolean {
    return this.claimed[offset] === 1;
  }

  private ranges(wanted: (i: number) => boolean): Range[] {
    const out: Range[] = [];
    for (let i = 0; i < this.bytes.length; i++) {
      if (!wanted(i)) continue;
      const last = out[out.length - 1];
      if (last && last.offset + last.length === i) last.length++;
      else out.push({ offset: i, length: 1 });
    }
    return out;
  }

  unexplained(): Range[] {
    return this.ranges((i) => !this.claimed[i] && !this.ignored[i]);
  }

  /** Declared padding that no element claims. */
  padding(): Range[] {
    return this.ranges((i) => !this.claimed[i] && this.ignored[i] === 1);
  }
}

export class ProjectBuilder {
  readonly elements = new Map<string, Element>();
  private readonly roots: string[] = [];
  private readonly pitches = new Map<string, number[]>();

  /** A `root` element is reached by playback without a reference from another one. */
  add(id: string, kind: ElementKind, value: unknown, options: { refs?: Ref[]; raw?: string; root?: boolean; numbered?: boolean; pitches?: number[] } = {}): void {
    this.elements.set(id, {
      id, kind, value, refs: options.refs ?? [], reachable: false,
      ...(options.raw === undefined ? {} : { raw: options.raw }), ...(options.numbered ? { numbered: true } : {}),
    });
    if (options.root) this.roots.push(id);
    if (options.pitches) this.pitches.set(id, options.pitches);
  }

  /** The player also selects this element by its number (V16), so playback reaches it. */
  number(id: string): void {
    const element = this.elements.get(id);
    if (!element) return;
    element.numbered = true;
    this.roots.push(id);
  }

  has(id: string): boolean {
    return this.elements.has(id);
  }

  /** `entries` are pattern numbers with their transposition. */
  channel(subtune: number, voice: number, orderId: string, order: { pattern: string; transpose: number }[], loop?: number): NeutralChannel {
    const notes = order.flatMap((e) => (this.pitches.get(e.pattern) ?? []).map((p) => p + e.transpose));
    return { subtune, voice, orderId, order, ...(loop === undefined ? {} : { loop }), notes };
  }

  finish(format: ProjectFormat, neutral: Neutral, map: ByteMap, probe?: Project["probe"]): Project {
    const queue = this.roots.slice();
    while (queue.length) {
      const element = this.elements.get(queue.pop()!);
      if (!element || element.reachable) continue;
      element.reachable = true;
      for (const ref of element.refs) queue.push(ref.to);
    }
    return { format, elements: [...this.elements.values()], neutral, unexplained: map.unexplained(), padding: map.padding(), ...(probe ? { probe } : {}) };
  }
}

/**
 * Whether some voice can play a note before its first instrument column, so that the player takes the instrument that it
 * starts with. `first` names what a pattern holds first: a note without an instrument, or an instrument.
 */
export function notesBeforeInstrument(orders: readonly (readonly string[])[], first: ReadonlyMap<string, "note" | "instrument">): boolean {
  return orders.some((order) => order.map((p) => first.get(p)).find((kind) => kind !== undefined) === "note");
}

/** Collects the references of one value: `ref()` returns the placeholder. */
export function refList(): { refs: Ref[]; ref(to: string, at?: number): "@" } {
  const refs: Ref[] = [];
  return { refs, ref: (to, at = 0) => (refs.push({ to, at }), "@") };
}

/**
 * Splits a table into programs. A program ends with a row for which `ends` is true. With `free`, a row for which it is
 * true and that no reference names is unused space between programs. Returns the first and last row of each program.
 */
export function segments(rows: number, ends: (row: number) => boolean, free: (row: number) => boolean = () => false): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let row = 0; row < rows; row++) {
    if (start < 0) {
      if (free(row)) continue;
      start = row;
    }
    if (ends(row) || row === rows - 1) {
      out.push([start, row]);
      start = -1;
    }
  }
  return out;
}

/** Maps each row of a segmented table to the program that holds it. */
export function rowTargets(name: string, list: readonly [number, number][]): (row: number) => { to: string; at: number } | undefined {
  const map = new Map<number, { to: string; at: number }>();
  for (const [first, last] of list) for (let row = first; row <= last; row++) map.set(row, { to: `${name} ${first}`, at: row - first });
  return (row) => map.get(row);
}
