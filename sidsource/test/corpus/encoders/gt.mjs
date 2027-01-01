// GoatTracker 2.77 songs (GTS5), from the layout of src/gsong.c and the table semantics of src/gplay.c.
import { sng } from "../../helpers/projectKit.mjs";
import { unsupported } from "../spec.mjs";

const signed = (v) => v & 255;
const NOTE = 0x60;

export function encodeGoatTracker(song) {
  if (song.sids !== 1) unsupported("a second SID needs GTUltra, whose relocator the tests do not have");
  if (song.multiplier !== 1) unsupported("a GoatTracker song file stores no speed multiplier");
  const wave = [], pulse = [], filter = [], speed = [];
  const pointer = (table, rows, loop) => {
    if (!rows.length) return 0;
    const first = table.length + 1;
    table.push(...rows, [0xff, loop === undefined ? 0 : first + loop]);
    if (table.length > 255) unsupported("a table holds at most 255 rows");
    return first;
  };
  const speedEntry = (left, right) => {
    let at = speed.findIndex((e) => e[0] === left && e[1] === right);
    if (at < 0) at = speed.push([left, right]) - 1;
    return at + 1;
  };
  const waveRow = (step) => {
    if (step.delay !== undefined) return step.delay <= 15 ? [step.delay, 0x80] : unsupported("a wave delay is at most 15 calls");
    const right = step.abs !== undefined ? 0x80 + step.abs : step.s === undefined ? 0x80 : step.s >= 0 ? step.s : 0x80 + step.s;
    return [step.w === undefined ? 0 : step.w < 0x10 ? 0xe0 | step.w : step.w, right];
  };
  const pulseRow = (step) => (step.set !== undefined ? [0x80 | (step.set >> 8), step.set & 255] : [step.n, signed(step.add)]);
  const filterRows = (step) => {
    if (step.set === undefined) return [[step.n, signed(step.add)]];
    const { mode, res, mask, cutoff } = step.set;
    return [[0x80 | (mode << 4), (res << 4) | mask], [0x00, cutoff]];
  };
  const instruments = song.instruments.map((ins) => {
    const vibrato = ins.vibrato ? speedEntry(ins.vibrato.speed, ins.vibrato.depth) : 0;
    const filterSteps = (ins.filter ?? []).map(filterRows);
    const filterLoop = ins.filterLoop === undefined ? undefined : filterSteps.slice(0, ins.filterLoop).flat().length;
    return {
      name: ins.name.slice(0, 15),
      fields: [ins.ad, ins.sr, pointer(wave, ins.wave.map(waveRow), ins.waveLoop), pointer(pulse, (ins.pulse ?? []).map(pulseRow), ins.pulseLoop),
        pointer(filter, filterSteps.flat(), filterLoop), vibrato, ins.vibrato?.delay ?? 0, ins.hardRestart ? 2 : 0x82, 0x09],
    };
  });
  if (instruments.length > 63) unsupported("GoatTracker has 63 instruments");
  const PITCH = { up: 1, down: 2, porta: 3 };
  const effect = (fx) => {
    if (PITCH[fx.t]) return [PITCH[fx.t], speedEntry(fx.v >> 8, fx.v & 255)];
    switch (fx.t) {
      case "vibrato": return [4, speedEntry(fx.speed, fx.depth)];
      case "ad": return [5, fx.v];
      case "sr": return [6, fx.v];
      case "waveform": return [7, fx.v];
      case "cutoff": return [0xc, fx.v];
      case "volume": return [0xd, fx.v];
      case "funk": return [0xe, speedEntry(fx.v[0], fx.v[1])];
      case "tempo": return [0xf, fx.v];
      case "trackTempo": return [0xf, 0x80 | fx.v];
      default: return unsupported(`no GoatTracker command for ${fx.t}`);
    }
  };
  const patterns = song.patterns.map((rows) => {
    if (rows.length > 128) unsupported("a GoatTracker pattern has at most 128 rows");
    return rows.map((r) => {
      const note = r.n === "off" ? 0xbe : r.n === "on" ? 0xbf : r.n === undefined ? 0xbd : NOTE + r.n;
      if (typeof r.n === "number" && note > 0xbc) unsupported("GoatTracker's highest note is G#7");
      // A tie is the instant tone portamento 3 00.
      const [command, data] = r.tie ? [3, 0] : r.fx ? effect(r.fx) : [0, 0];
      return [note, r.i === undefined ? 0 : r.i + 1, command, data];
    });
  });
  // The start tempo is set by command F (or E for funk tempo) on the first row of the first pattern of voice 1.
  if (song.tempo !== 6) {
    const first = song.voices[0][0].p;
    patterns.push(patterns[first].map((r) => [...r]));
    const head = patterns.at(-1)[0];
    if (head[2]) unsupported("the first row holds a command and the start tempo");
    [head[2], head[3]] = effect(Array.isArray(song.tempo) ? { t: "funk", v: song.tempo } : { t: "tempo", v: song.tempo });
  }
  const restarts = [];
  const lists = (voices, loops) => voices.map((entries, v) => {
    const bytes = [], starts = [];
    let transpose = 0;
    for (let at = 0; at < entries.length;) {
      const e = entries[at];
      let n = 1;
      while (n < 16 && at + n !== loops[v] && entries[at + n]?.p === e.p && (entries[at + n].t ?? 0) === (e.t ?? 0)) n++;
      const t = e.t ?? 0;
      if (t < -16 || t > 14) unsupported("an order list transposes by -16 to 14 semitones");
      // A loop target restores its transposition.
      starts[at] = bytes.length;
      if (t !== transpose || (at === loops[v] && at > 0)) bytes.push(0xf0 + t);
      transpose = t;
      if (n > 1) bytes.push(0xd0 + n - 1);
      // A changed start tempo lives in a copy of the first pattern of voice 1, which only the first entry plays.
      bytes.push(v === 0 && at === 0 && song.tempo !== 6 ? patterns.length - 1 : e.p);
      at += n;
    }
    restarts.push(starts[loops[v]] ?? 0);
    return bytes;
  });
  const subtunes = [lists(song.voices, song.loops), ...(song.subtunes ?? []).map((s) => lists(s.voices, s.loops))];
  return sng({ title: song.title, author: song.author, copyright: song.copyright, subtunes, restarts, instruments, wave, pulse, filter, speed, patterns });
}
