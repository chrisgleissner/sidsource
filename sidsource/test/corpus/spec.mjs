// The neutral description of a minimal tracker project. The encoders of this directory turn it into the bytes of one
// editor's project format; a feature that a format cannot express makes its encoder throw `Unsupported`.
//
// Pitches are semitones above C-0 (C-4 is 48). `instruments[0]` is the first instrument of the project.
export class Unsupported extends Error {
  constructor(what) { super(what); this.name = "Unsupported"; }
}
export const unsupported = (what) => { throw new Unsupported(what); };

export const C4 = 48;

/** A row of a pattern. `n` is a pitch, "off", "on" (the gate on again) or absent; `i` an instrument index; `fx` one effect `{ t, ... }`. */
export const row = (n, i, extra = {}) => ({ n, i, ...extra });

/** A pattern of `length` rows with `rows` as `{ index: row }`. */
export const pattern = (length, rows = {}) => Array.from({ length }, (_, at) => rows[at] ?? {});

export const instrument = (extra = {}) => ({ name: "lead", ad: 0x09, sr: 0xa8, hardRestart: true, wave: [{ w: 0x21, s: 0 }], ...extra });

/** A looping song of up to three voices per SID. `voices[v]` is the list of `{ p, t }` entries of voice v. */
export function song({ instruments = [instrument()], patterns, voices, loops, sids = 1, ...extra }) {
  const count = 3 * sids;
  const rows = patterns[0].length;
  const all = [...patterns, pattern(rows)];
  const lists = Array.from({ length: count }, (_, v) => voices[v]?.length ? voices[v] : [{ p: all.length - 1 }]);
  return { title: "Corpus", author: "Tester", copyright: "none", tempo: 6, multiplier: 1, sids, instruments, patterns: all, voices: lists, loops: loops ?? lists.map(() => 0), ...extra };
}
