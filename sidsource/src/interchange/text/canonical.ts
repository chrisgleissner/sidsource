// One shape for one meaning, shared by the reader and the writer: held notes are one entry, a pattern that repeats
// another (also transposed) is that pattern, and repeated sections carry a name.
import type { Entry, Meaning, OrderItem, Pattern, Section, VoicePart } from "./meaning.js";

const plainHold = (e: Entry): boolean => e.kind === "tie" && e.change === undefined && e.fermata === undefined;

function mergeHolds(entries: Entry[]): Entry[] {
  const out: Entry[] = [];
  for (const entry of entries) {
    const last = out[out.length - 1];
    const joins = last && (plainHold(entry) || (entry.kind === "rest" && last.kind === "rest" && entry.fermata === undefined));
    if (joins && last.fermata === undefined && last.length + entry.length <= 64) out[out.length - 1] = { ...last, length: last.length + entry.length };
    else out.push(entry);
  }
  return out;
}

const firstPitch = (p: Pattern): number | undefined => p.entries.find((e) => e.pitch !== undefined && !e.drum)?.pitch ?? p.arpeggio?.notes[0];

/** The pattern moved by `by` semitones. */
function moved(p: Pattern, by: number): Pattern {
  const note = (name: string | number) => typeof name === "number" ? name : noteName(noteNumber(name) + by);
  return {
    ...p,
    ...(p.arpeggio ? { arpeggio: { ...p.arpeggio, notes: p.arpeggio.notes.map((n) => n + by) } } : {}),
    entries: p.entries.map((e) => {
      if (e.drum || e.pitch === undefined) return e;
      return { ...e, pitch: e.pitch + by, ...(e.slideFrom === undefined ? {} : { slideFrom: e.slideFrom + by }), ...(e.bend ? { bend: { ...e.bend, to: note(e.bend.to) } } : {}) };
    }),
  };
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (midi: number): string => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
export function noteNumber(name: string): number {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name)!;
  return NAMES.indexOf(m[1]!.toUpperCase()) + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12 * (Number(m[3]) + 1);
}

/** A text form that is equal for equal values, whatever the order of their keys. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value instanceof Map) return stable(Object.fromEntries(value));
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((k) => (value as any)[k] !== undefined).map((k) => `${k}:${stable((value as any)[k])}`).join(",")}}`;
  }
  return typeof value === "number" ? String(Math.round(value * 1e6) / 1e6) : JSON.stringify(value) ?? "";
}

function itemsRenamed(items: OrderItem[], rename: Map<string, { name: string; by: number }>): OrderItem[] {
  return items.map((item) => {
    const to = item.pattern === null ? undefined : rename.get(item.pattern);
    return to ? { ...item, pattern: to.name, transpose: item.transpose + to.by } : item;
  });
}

/** Joins equal neighbours of an order list, but never across the place where it loops. */
function joinItems(items: OrderItem[], loopTo: number | undefined): { items: OrderItem[]; loopTo: number | undefined } {
  const out: OrderItem[] = [];
  let loop = loopTo;
  items.forEach((item, i) => {
    const last = out[out.length - 1];
    if (i === loopTo) loop = out.length;
    if (last && i !== loopTo && last.pattern === item.pattern && last.transpose === item.transpose && !last.fade && !item.fade) {
      out[out.length - 1] = { ...last, count: last.count + item.count };
    } else out.push(item);
  });
  return { items: out, loopTo: loop };
}

export function canonical(m: Meaning): Meaning {
  const voices: VoicePart[] = [];
  const renames = new Map<string, Map<string, { name: string; by: number }>>();
  for (const voice of m.voices) {
    const patterns = new Map<string, Pattern>();
    const rename = new Map<string, { name: string; by: number }>();
    const seen = new Map<string, { name: string; first: number }>();
    const used = [...voice.order, ...m.songs.flatMap((song) => (song.sections ?? []).flatMap((s) => s.play[`v${voice.id}`] ?? []))];
    for (const [name, raw] of voice.patterns) {
      const pattern: Pattern = { ...raw, entries: mergeHolds(raw.entries) };
      const first = firstPitch(pattern);
      // A short pattern says more under its own name than as a transposition of another.
      const shift = first !== undefined && pattern.entries.length >= 4 ? first : 60;
      const key = stable(moved(pattern, 60 - shift));
      const twin = seen.get(key);
      const by = twin ? shift - twin.first : 0;
      if (twin && used.every((item) => item.pattern !== name || Math.abs(item.transpose + by) <= 48)) rename.set(name, { name: twin.name, by });
      else {
        patterns.set(name, pattern);
        if (!twin) seen.set(key, { name, first: shift });
      }
    }
    renames.set(`v${voice.id}`, rename);
    const joined = joinItems(itemsRenamed(voice.order, rename), voice.loopTo);
    voices.push({ ...voice, patterns, order: joined.items, ...(joined.loopTo === undefined ? {} : { loopTo: joined.loopTo }) });
  }
  const songs = m.songs.map((song) => {
    if (!song.sections) return song;
    // A section says its metre and tempo only where they differ from the song's.
    const meter = stable(m.meter ?? { sig: "4/4", beats: 4, groups: [1, 1, 1, 1] });
    const tempo = stable(song.tempo ?? m.tempo);
    const sections = song.sections.map(({ meter: ownMeter, tempo: ownTempo, ...section }): Section => ({
      ...section,
      ...(ownMeter && stable(ownMeter) !== meter ? { meter: ownMeter } : {}),
      ...(ownTempo !== undefined && stable(ownTempo) !== tempo ? { tempo: ownTempo } : {}),
      play: Object.fromEntries(Object.entries(section.play).map(([key, items]) => [key, joinItems(itemsRenamed(items, renames.get(key) ?? new Map()), undefined).items])),
    }));
    // A section that occurs more than once gets a name, so that the text says it once.
    const count = new Map<string, number>();
    for (const s of sections) count.set(stable({ ...s, name: undefined }), (count.get(stable({ ...s, name: undefined })) ?? 0) + 1);
    const names = new Map<string, string>();
    const taken = new Set(sections.map((s) => s.name));
    let next = 0;
    return {
      ...song,
      sections: sections.map((s) => {
        const key = stable({ ...s, name: undefined });
        if (s.name || count.get(key)! < 2) return s;
        if (!names.has(key)) {
          let name: string;
          do name = `part${++next}`; while (taken.has(name));
          names.set(key, name);
        }
        return { ...s, name: names.get(key)! };
      }),
    };
  });
  return { ...m, voices, songs };
}
