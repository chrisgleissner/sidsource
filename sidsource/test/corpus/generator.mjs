// Seeded random tracker projects: the same seed gives the same definition and the same bytes.
import { encode } from "./build.mjs";
import { FORMAT_IDS } from "./formats.mjs";
import { instrument, pattern, row, song } from "./spec.mjs";

/** mulberry32: a small generator with a 32-bit state. */
export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  const chance = (p) => next() < p;
  return { int, pick, chance };
}

/** The effects a pattern row may hold, with whether they change the pitch that a note starts with. */
const EFFECTS = [
  (r) => ({ t: "up", v: r.int(1, 8) * 0x20 }),
  (r) => ({ t: "down", v: r.int(1, 8) * 0x20 }),
  (r) => ({ t: "vibrato", speed: r.int(1, 7), depth: r.int(1, 7) }),
  (r) => ({ t: "porta", v: r.int(1, 8) * 0x20 }),
  (r) => ({ t: "ad", v: r.int(0, 255) }),
  (r) => ({ t: "sr", v: r.int(0, 255) }),
  (r) => ({ t: "volume", v: r.int(1, 15) }),
  (r) => ({ t: "tempo", v: r.int(3, 9) }),
  (r) => ({ t: "cutoff", v: r.int(1, 255) }),
];

/**
 * Each feature changes a definition in place. `pitch` marks features after which the pitches at the note starts are
 * not those of the rows.
 */
const FEATURES = {
  transpose: (r, s) => { for (const list of s.voices) for (const entry of list) if (r.chance(0.4)) entry.t = r.int(-7, 7); },
  loop: (r, s) => { s.loops = s.voices.map((list) => r.int(0, list.length - 1)); },
  funk: (r, s) => { s.tempo = [r.int(5, 9), r.int(3, 5)]; },
  multiplier: (r, s) => { s.multiplier = r.pick([2, 3, 4]); },
  stereo: (r, s) => { s.sids = 2; s.voices.push(...s.voices.map((list) => list.map((e) => ({ ...e })))); s.loops.push(...s.loops); },
  subtunes: (r, s) => { s.subtunes = Array.from({ length: r.int(1, 3) }, () => ({ voices: s.voices.map((list) => list.map((e) => ({ ...e }))), loops: [...s.loops] })); },
  pulse: (r, s) => {
    for (const ins of s.instruments) {
      ins.wave = [{ w: 0x41, s: 0 }];
      ins.pulse = [{ set: r.int(1, 255) * 16 }, ...(r.chance(0.6) ? [{ add: r.int(-64, 64), n: r.int(1, 64) }] : [])];
      if (r.chance(0.3)) ins.pulseLoop = 0;
    }
  },
  filter: (r, s) => {
    const mask = (1 << Math.min(3, s.voices.length)) - 1;
    s.instruments[0].filter = [{ set: { mode: r.int(1, 7), res: r.int(0, 15), mask, cutoff: r.int(1, 255) } }, ...(r.chance(0.5) ? [{ add: r.int(-8, 8), n: r.int(1, 60) }] : [])];
  },
  waveProgram: { pitch: true, apply: (r, s) => {
    const ins = r.pick(s.instruments);
    ins.wave = Array.from({ length: r.int(2, 6) }, () => ({ w: r.pick([0x11, 0x21, 0x41, 0x81, 0x15, 0x23, 0x19, 0x31]), ...(r.chance(0.2) ? { abs: r.int(24, 90) } : { s: r.int(r.chance(0.2) ? -12 : 0, 12) }) }));
    if (r.chance(0.5)) ins.waveLoop = r.int(0, ins.wave.length - 1);
  } },
  waveDelay: (r, s) => { const ins = r.pick(s.instruments); ins.wave.push({ delay: r.int(1, 15) }, { w: r.pick([0x11, 0x21]), s: 0 }); },
  effects: { pitch: true, apply: (r, s) => {
    const kinds = [r.pick(EFFECTS), r.pick(EFFECTS)];
    for (const rows of s.patterns.slice(0, -1)) for (const at of rows.keys()) if (r.chance(0.25)) rows[at] = { ...rows[at], fx: r.pick(kinds)(r) };
  } },
  ties: { pitch: true, apply: (r, s) => { for (const rows of s.patterns) for (const [at, cell] of rows.entries()) if (at && typeof cell.n === "number" && r.chance(0.5)) rows[at] = { n: cell.n, tie: true }; } },
  vibratoInstrument: { pitch: true, apply: (r, s) => { r.pick(s.instruments).vibrato = { speed: r.int(1, 7), depth: r.int(1, 7), delay: r.int(1, 20) }; } },
  noHardRestart: { pitch: true, apply: (r, s) => { r.pick(s.instruments).hardRestart = false; } },
};
export const FEATURE_NAMES = Object.keys(FEATURES);

function base(r) {
  const instruments = Array.from({ length: r.int(1, 3) }, (_, i) => instrument({ name: `ins ${i + 1}`, ad: r.int(0, 0x0f), sr: (r.int(4, 15) << 4) | r.int(0, 10), wave: [{ w: r.pick([0x11, 0x21]), s: 0 }] }));
  const rows = r.pick([8, 16]);
  const patterns = Array.from({ length: r.int(1, 3) }, () => {
    const cells = {};
    for (let at = 0; at < rows; at += r.int(1, 3)) cells[at] = at && r.chance(0.2) ? row("off") : row(r.int(24, 76), r.int(0, instruments.length - 1));
    return pattern(rows, cells);
  });
  const voices = Array.from({ length: r.int(1, 3) }, () => Array.from({ length: r.int(1, 4) }, () => ({ p: r.int(0, patterns.length - 1) })));
  return song({ title: `Seed ${r.int(0, 9999)}`, author: "Generator", instruments, patterns, voices, tempo: r.int(4, 8) });
}

/** The case of a seed: a format, a definition and the features it combines. Features the format cannot express are left out. */
export function generate(seed, formats = FORMAT_IDS) {
  const format = formats[random(seed ^ 0x5eed).int(0, formats.length - 1)];
  const wanted = random(seed ^ 0xfea7);
  const count = wanted.int(0, 4);
  const names = [...new Set(Array.from({ length: count }, () => wanted.pick(FEATURE_NAMES)))].sort((a, b) => FEATURE_NAMES.indexOf(a) - FEATURE_NAMES.indexOf(b));
  const build = (features) => {
    const r = random(seed);
    const spec = base(r);
    let pitch = false;
    for (const name of features) {
      const feature = FEATURES[name];
      (typeof feature === "function" ? feature : feature.apply)(random((seed * 31 + FEATURE_NAMES.indexOf(name)) | 0), spec);
      pitch ||= Boolean(feature.pitch);
    }
    return { spec, expect: pitch ? { notes: false } : {} };
  };
  // Adds the features one at a time and keeps each one that the format can still express.
  let features = [], built = build(features), encoded = encode(format, built.spec);
  if (encoded.unsupported) throw new Error(`seed ${seed}: ${format} cannot express the base song: ${encoded.unsupported}`);
  for (const name of names) {
    const next = build([...features, name]);
    const result = encode(format, next.spec);
    if (!result.unsupported) [features, built, encoded] = [[...features, name], next, result];
  }
  return { seed, format, features, ...built, bytes: encoded.bytes };
}
