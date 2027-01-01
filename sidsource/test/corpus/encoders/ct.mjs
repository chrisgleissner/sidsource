// CheeseCutter 2.x songs with the player built from the local sources; table semantics from src/c64/player_v4.acme.
import { ctFile, ctInflated, orderList } from "../../helpers/ctFixtures.mjs";
import { buildCtPlayer } from "../../helpers/ctPlayerBuild.mjs";
import { unsupported } from "../spec.mjs";

const LOAD = 0x0e00, SONG_DATA = 0x2000;
/** Where the instrument names lie in the inflated content: after the memory, the settings and four texts. */
const NAMES = 0x10000 + 261 + 160;
let player;
export const ctPlayer = () => (player ??= { bytes: buildCtPlayer() }).bytes;

export function encodeCheeseCutter(song) {
  if (song.sids !== 1) unsupported("a second SID needs the stereo branch, which has no project reader");
  if ((song.subtunes?.length ?? 0) + 1 > 32) unsupported("at most 32 subtunes");
  if (song.multiplier > 15) unsupported("the multiplier is at most 15");
  const wave = [], pulse = [], filter = [], cmds = {}, chord = [];
  const waveRow = (step) => {
    if (step.delay !== undefined) return step.delay <= 15 ? [0, step.delay] : unsupported("a wave delay is at most 15 calls");
    if (step.s < 0) unsupported("a wave program transposes upwards only");
    const first = step.abs !== undefined ? 0x80 + step.abs : (step.s ?? 0);
    const second = step.w === undefined ? 0 : step.w < 0x10 ? 0xe0 | step.w : step.w;
    if (second > 0xef) unsupported("a waveform above $DF has no encoding");
    return [first, second];
  };
  const wavePointer = (ins) => {
    const first = 1 + wave.length;
    wave.push(...ins.wave.map(waveRow), ins.waveLoop === undefined ? [0x7e, 0] : [0x7f, first + ins.waveLoop]);
    if (wave.length > 255) unsupported("the wave table has 256 rows");
    return first;
  };
  /** Pulse and filter entries are numbered from 1; next 0 is the following entry, $7F stops. */
  const sweepPointer = (table, steps, loop, encode) => {
    if (!steps?.length) return 0;
    const first = 1 + table.length;
    for (const [n, step] of steps.entries()) {
      const last = n === steps.length - 1;
      table.push([...encode(step), last ? (loop === undefined ? 0x7f : first + loop) : 0]);
    }
    if (table.length > 63) unsupported("a sweep table has 64 entries");
    return first;
  };
  const pulseEntry = (step) => {
    if (step.set !== undefined) {
      if (step.set & 0x0f) unsupported("a pulse width is stored in steps of 16");
      return [0x00, 0x00, (step.set & 0xf0) | (step.set >> 8)];
    }
    return [(step.n - 1) | (step.add < 0 ? 0x80 : 0), Math.abs(step.add), 0xff];
  };
  const filterEntry = (step) => {
    if (step.set !== undefined) {
      const { mode, res, mask, cutoff } = step.set;
      return [0x80 | (mode << 4), (res << 4) | mask, cutoff];
    }
    return [step.n - 1, step.add & 255, 0xff];
  };
  if (song.instruments.length > 48) unsupported("CheeseCutter has 48 instruments");
  const instruments = Object.fromEntries(song.instruments.map((ins, n) => {
    if (ins.vibrato) unsupported("a CheeseCutter instrument has no vibrato");
    const columns = [ins.ad, ins.sr, ins.hardRestart ? 0x80 : 0x40, 0x09, sweepPointer(filter, ins.filter, ins.filterLoop, filterEntry),
      sweepPointer(pulse, ins.pulse, ins.pulseLoop, pulseEntry), 0x00, wavePointer(ins)];
    // A test can set columns of the instrument table that a definition has no form for.
    for (const [at, value] of Object.entries(ins.bytes ?? {})) columns[at] = value;
    return [n, columns];
  }));
  const command = (type, a, b) => {
    const at = Object.keys(cmds).length + 1;
    if (at >= 0x40) unsupported("the command table has 64 rows");
    cmds[at] = [type, a, b];
    return at;
  };
  const effect = (fx) => {
    switch (fx.t) {
      case "up": return command(0, fx.v >> 8, fx.v & 255);
      case "down": return command(1, fx.v >> 8, fx.v & 255);
      case "vibrato": return command(2, 0, ((fx.speed & 15) << 4) | (fx.depth & 15));
      case "porta": return command(7, fx.v >> 8, fx.v & 255);
      case "ad": return command(4, fx.v, song.instruments[0].sr);
      case "sr": return command(4, song.instruments[0].ad, fx.v);
      case "volume": return 0xe0 | fx.v;
      case "tempo": return fx.v >= 2 && fx.v <= 16 ? 0xf0 | (fx.v - 1) : unsupported("a speed command sets 2 to 16 calls");
      default: return unsupported(`no CheeseCutter command for ${fx.t}`);
    }
  };
  if (song.patterns.length > 127) unsupported("CheeseCutter has 128 sequences");
  const sequences = {};
  for (const [p, rows] of song.patterns.entries()) {
    if (rows.length > 64) unsupported("a CheeseCutter sequence has at most 64 rows");
    const bytes = new Uint8Array(256);
    rows.forEach((r, at) => {
      const note = r.n === "off" ? 1 : r.n === "on" ? 2 : r.n === undefined ? 0 : r.n;
      if (typeof r.n === "number" && (note < 3 || note > 0x5e)) unsupported("the note is outside the range");
      bytes.set([r.i === undefined ? 0xf0 : 0xc0 + r.i, r.tie ? 0x5f : 0xf0, 0x60 + note, r.fx ? effect(r.fx) : 0], at * 4);
    });
    if (rows.length < 64) bytes[rows.length * 4] = 0xbf;
    sequences[p + 1] = bytes;
  }
  const lists = (voices, loops) => voices.map((entries, v) => orderList(entries.map((e) => [e.t ?? 0, e.p + 1]), loops[v]));
  const subtunes = [song, ...(song.subtunes ?? [])].map((s) => lists(s.voices, s.loops));
  let speed = song.tempo - 1;
  if (Array.isArray(song.tempo)) {
    // A speed below 2 reads the row lengths from the chord table, whose end byte names the loop position.
    chord.push(song.tempo[0] - 1, song.tempo[1] - 1, 0x80);
    speed = 1;
  }
  const inflated = ctInflated({
    sequences, orders: subtunes[0], subtunes, instruments, wave, pulse, filter, chord, chordIndex: [0, 0], cmds, speed,
    multiplier: song.multiplier, title: song.title, author: song.author,
  });
  inflated.set(ctPlayer().subarray(2, 2 + SONG_DATA - LOAD), LOAD);
  song.instruments.forEach((ins, n) => inflated.set(Buffer.from(ins.name.slice(0, 32).padEnd(32), "latin1"), NAMES + 32 * n));
  return ctFile(inflated);
}
