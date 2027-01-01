// SID-Wizard 1.9 modules (SWM1, SWMS), from SWM-spec.src, the user manual and the table readers of player.asm.
import { buildSwm } from "../../helpers/swmKit.mjs";
import { unsupported } from "../spec.mjs";

const signed = (v) => v & 255;
const WF = 16;

export function encodeSidWizard(song) {
  if (song.sids > 2) unsupported("the tests write SID-Wizard modules of one or two SIDs");
  if ((song.subtunes?.length ?? 0) + 1 > 8) unsupported("at most 8 subtunes");
  const waveRow = (step) => {
    // Waveform values 0 to 15 repeat a row; 0x80 leaves the pitch, 0xFF the detune.
    if (step.delay !== undefined) return step.delay <= 15 ? [step.delay, 0x80, 0xff] : unsupported("a wave delay is at most 15 calls");
    const arp = step.abs !== undefined ? 0x81 + step.abs : step.s === undefined ? 0x80 : step.s >= 0 ? step.s : 0x100 + step.s;
    if (step.abs !== undefined && step.abs + 0x81 > 0xdf) unsupported("an absolute pitch ends at $DF");
    if (step.w !== undefined && (step.w < 0x10 || step.w > 0xfd)) unsupported("a waveform value below $10 is a repeat count");
    return [step.w ?? 0, arp, 0];
  };
  const pulseRow = (step) => (step.set !== undefined ? [0x80 | (step.set >> 8), step.set & 255, 0] : [step.n, signed(step.add), 0]);
  const filterRow = (step) => {
    if (step.set === undefined) return [step.n, signed(step.add), 0];
    const { mode, res, cutoff } = step.set;
    return [0x80 | (mode << 4) | res, cutoff, 0];
  };
  /** A table of 3-byte rows ending with $FF; a jump holds the offset of its target from the start of the instrument. */
  const table = (rows, loop, start) => [...rows.flat(), ...(loop === undefined ? [] : [0xfe, start + 3 * loop, 0]), 0xff];
  const users = (index) => song.voices.map((list, v) => (list.some((e) => song.patterns[e.p].some((r) => r.i === index)) ? v % 3 : -1)).filter((v) => v >= 0);
  const instruments = song.instruments.map((ins, index) => {
    for (const step of ins.filter ?? []) {
      // The player routes each voice that plays a filtered instrument; the mask is not stored.
      if (step.set && step.set.mask !== users(index).reduce((m, v) => m | (1 << v), 0)) unsupported("SID-Wizard routes the voices that play a filtered instrument");
    }
    const wf = table(ins.wave.map(waveRow), ins.waveLoop, WF);
    const pwAt = WF + wf.length;
    const pw = table((ins.pulse ?? []).map(pulseRow), ins.pulseLoop, pwAt);
    const ftAt = pwAt + pw.length;
    const ft = table((ins.filter ?? []).map(filterRow), ins.filterLoop, ftAt);
    const vib = ins.vibrato ? ((ins.vibrato.depth & 15) << 4) | (ins.vibrato.speed & 15) : 0;
    const control = ins.hardRestart ? 0x1a : 0x18;
    const data = [control, 0x0f, 0x00, ins.ad, ins.sr, vib, ins.vibrato?.delay ?? 0, 0, 1, 0, pwAt, ftAt, 0, 0, 0, 0x09, ...wf, ...pw, ...ft];
    if (data.length > 128) unsupported("an instrument holds at most 128 bytes");
    // A test can set bytes of the instrument that a definition has no form for.
    for (const [at, value] of Object.entries(ins.bytes ?? {})) data[at] = value;
    return { data, name: ins.name.slice(0, 8).padEnd(8, " ") };
  });
  if (instruments.length > 62) unsupported("SID-Wizard has 62 instruments");
  const effect = (fx) => {
    switch (fx.t) {
      case "up": return [0x01, fx.v >> 4];
      case "down": return [0x02, fx.v >> 4];
      case "porta": return [0x03, fx.v >> 4];
      case "waveform": return [0x04, fx.v];
      case "ad": return [0x05, fx.v];
      case "sr": return [0x06, fx.v];
      case "vibrato": return [0x08, ((fx.depth & 15) << 4) | (fx.speed & 15)];
      case "cutoff": return [0x0f, fx.v];
      case "tempo": return [0x10, fx.v];
      case "funk": return [0x11, (fx.v[0] << 4) | fx.v[1]];
      case "trackTempo": return [0x13, fx.v];
      case "volume": return [0xa0 | fx.v];
      default: return unsupported(`no SID-Wizard effect for ${fx.t}`);
    }
  };
  const patterns = song.patterns.map((rows) => {
    if (rows.length > 249) unsupported("a SID-Wizard pattern has at most 249 rows");
    const packed = [];
    for (const r of rows) {
      const note = r.n === "off" ? 0x7e : r.n === "on" ? 0x7d : r.n === undefined ? 0 : r.n + 1;
      if (typeof r.n === "number" && note > 0x5f) unsupported("SID-Wizard's highest note is A#7");
      const column = r.tie ? 0x3f : r.i === undefined ? undefined : r.i + 1;
      const fx = r.fx ? effect(r.fx) : undefined;
      if (column === undefined && !fx) { packed.push(note); continue; }
      packed.push(note | 0x80, (column ?? 0) | (fx ? 0x80 : 0), ...(fx ?? []));
    }
    if (packed.length > 250) unsupported("a SID-Wizard pattern has at most 250 bytes");
    return { packed, unpacked: packed.length, rows: rows.length };
  });
  const lists = (voices, loops) => voices.map((entries, v) => {
    const bytes = [];
    let transpose = 0, loopAt = 0;
    for (const [at, e] of entries.entries()) {
      const t = e.t ?? 0;
      if (t < -16 || t > 15) unsupported("an order list transposes by -16 to 15 semitones");
      if (at === loops[v]) loopAt = bytes.length;
      if (t !== transpose || (at === loops[v] && at > 0)) bytes.push(0x90 + t);
      transpose = t;
      bytes.push(e.p + 1);
    }
    if (bytes.length > 124) unsupported("a sequence holds at most 126 bytes");
    return [...bytes, 0xff, loopAt];
  });
  const seqs = [song, ...(song.subtunes ?? [])].flatMap((s) => lists(s.voices, s.loops));
  const tempo = Array.isArray(song.tempo) ? [song.tempo[0], 0x80 | song.tempo[1]] : [0x80 | song.tempo, 0x80 | song.tempo];
  return Buffer.from(buildSwm({
    magic: song.sids === 2 ? "SWMS" : "SWM1", speed: song.multiplier, seqs, patterns, instruments,
    subtunes: [song, ...(song.subtunes ?? [])].map(() => tempo), author: `${song.author}:${song.title}`.slice(0, 40),
  }));
}
