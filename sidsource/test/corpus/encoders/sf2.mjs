// SID Factory II songs: a driver of the editor's distribution with the song data written into it, at the addresses that
// its header blocks name (source/runtime/editor/driver/driver_info.cpp). Table and event meanings from
// dist/documentation/notes_driver11.txt.
import fs from "node:fs";
import path from "node:path";
import { toolPath } from "../../helpers/differentialTools.mjs";
import { unsupported } from "../spec.mjs";

const driverPath = (name) => path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers", name);
export const SF2_DRIVER_FILES = { 1: "sf2driver11_00.prg", 2: "sf2driver11_05_2sid.prg" };
export const sf2Available = () => Object.values(SF2_DRIVER_FILES).every((f) => fs.existsSync(driverPath(f)));

/** The table and music data addresses of the header blocks 3 and 5. */
function layout(memory, load) {
  const word = (at) => memory[at] | (memory[at + 1] << 8);
  const tables = {};
  let music;
  for (let at = load + 2; memory[at] !== 0xff; at += 2 + memory[at + 1]) {
    let p = at + 2;
    const end = p + memory[at + 1];
    if (memory[at] === 3) {
      while (p < end && memory[p] !== 0xff) {
        p += 3;
        let name = "";
        // The names are stored as screen codes: 1 to 26 are the lower case letters.
        while (memory[p]) name += String.fromCharCode(memory[p] <= 26 ? 96 + memory[p++] : memory[p++]);
        p++;
        const columnMajor = memory[p] === 1;
        p += 5;
        tables[name] = { address: word(p), columns: word(p + 2), rows: word(p + 4), columnMajor };
        p += 7;
      }
    } else if (memory[at] === 5) {
      music = {
        tracks: memory[p], orderLow: word(p + 1), orderHigh: word(p + 3), sequences: memory[p + 5],
        sequenceLow: word(p + 6), sequenceHigh: word(p + 8), orderSize: word(p + 10), order1: word(p + 12), sequenceSize: word(p + 14), sequence0: word(p + 16),
      };
    }
  }
  return { tables, music };
}

export function encodeSf2(song) {
  if (song.sids > 2) unsupported("the tests write SID Factory II songs of one or two SIDs");
  if (song.subtunes?.length) unsupported("the tests write one song per SID Factory II file");
  if (song.multiplier !== 1) unsupported("driver 11 plays one call per frame");
  const driver = fs.readFileSync(driverPath(SF2_DRIVER_FILES[song.sids]));
  const load = driver[0] | (driver[1] << 8);
  const memory = new Uint8Array(0x10000);
  memory.set(driver.subarray(2), load);
  const { tables, music } = layout(memory, load);
  let end = load + driver.length - 2;
  const write = (address, bytes) => {
    memory.set(bytes, address);
    end = Math.max(end, address + bytes.length);
  };
  const cell = (name, rowAt, values) => {
    const t = tables[name];
    if (rowAt >= t.rows) unsupported(`the ${name} table has ${t.rows} rows`);
    values.forEach((v, c) => write(t.address + (t.columnMajor ? c * t.rows + rowAt : rowAt * t.columns + c), [v]));
  };
  /** Appends a program; a jump to its own row ends it. */
  const program = (name, next, rows, loop, jump) => {
    if (!rows.length) return 0;
    const first = next[name];
    rows.forEach((r, n) => cell(name, first + n, r));
    const at = first + rows.length;
    cell(name, at, jump(loop === undefined ? at : first + loop));
    next[name] = at + 1;
    return first;
  };
  // Row 0 of each table stays a stop row for instruments without that program.
  const next = { Wave: 0, Pulse: 1, Filter: 1, Arp: 0 };
  cell("Pulse", 0, [0x7f, 0, 0]);
  cell("Filter", 0, [0x7f, 0, 0]);
  const waveRows = (steps) => steps.flatMap((step, n) => {
    const previous = steps.slice(0, n).reverse().find((s) => s.w !== undefined);
    if (step.delay !== undefined) return Array.from({ length: step.delay }, () => [previous.w, previous.abs !== undefined ? 0x80 + previous.abs : (previous.s ?? 0)]);
    if (step.s < 0) unsupported("a wave program transposes upwards only");
    if (step.w === undefined) unsupported("every wave row writes a waveform");
    if (step.w === 0x7f) unsupported("$7F is the jump row");
    return [[step.w, step.abs !== undefined ? 0x80 + step.abs : (step.s ?? 0)]];
  });
  const pulseRow = (step) => (step.set !== undefined ? [0x80 | (step.set >> 8), step.set & 255, 1] : [(step.add >> 8) & 15, step.add & 255, step.n]);
  const filterRow = (step) => {
    if (step.set === undefined) return [(step.add >> 4) & 15, (step.add << 4) & 255, step.n];
    const { mode, res, mask, cutoff } = step.set;
    return [0x80 | (mode << 4) | (cutoff >> 4), (cutoff << 4) & 255, (res << 4) | mask];
  };
  if (song.instruments.length > 32) unsupported("driver 11 has 32 instruments");
  song.instruments.forEach((ins, n) => {
    if (ins.vibrato) unsupported("a driver 11 instrument has no vibrato");
    const rows = waveRows(ins.wave);
    const loop = ins.waveLoop === undefined ? undefined : waveRows(ins.wave.slice(0, ins.waveLoop)).length;
    const wave = program("Wave", next, rows, loop ?? rows.length - 1, (to) => [0x7f, to]);
    const pulse = program("Pulse", next, (ins.pulse ?? []).map(pulseRow), ins.pulseLoop, (to) => [0x7f, 0, to]);
    const filter = program("Filter", next, (ins.filter ?? []).map(filterRow), ins.filterLoop, (to) => [0x7f, 0, to]);
    const columns = [ins.ad, ins.sr, (ins.hardRestart ? 0x80 : 0) | (ins.filter?.length ? 0x40 : 0), filter, pulse, wave];
    // A test can set columns of the instrument table that a definition has no form for.
    for (const [at, value] of Object.entries(ins.bytes ?? {})) columns[at] = value;
    cell("Instruments", n, columns);
  });
  const commands = [];
  const command = (values) => {
    const key = values.join();
    let at = commands.indexOf(key);
    if (at < 0) {
      at = commands.push(key) - 1;
      cell("Commands", at, values);
    }
    return at;
  };
  const effect = (fx) => {
    switch (fx.t) {
      case "up": return command([0, fx.v >> 8, fx.v & 255]);
      case "down": return command([0, (0x10000 - fx.v) >> 8, (0x10000 - fx.v) & 255]);
      case "vibrato": return command([1, fx.speed, fx.depth]);
      case "porta": return command([2, fx.v >> 8, fx.v & 255]);
      case "ad": return command([8, fx.v, song.instruments[0].sr]);
      case "sr": return command([8, song.instruments[0].ad, fx.v]);
      default: return unsupported(`no driver 11.00 command for ${fx.t}`);
    }
  };
  if (song.patterns.length > music.sequences) unsupported("too many sequences");
  song.patterns.forEach((rows, p) => {
    if (rows.length > 1024) unsupported("a sequence has at most 1024 rows");
    const out = [];
    let sounding = false, first = true, tied = false;
    for (const r of rows) {
      if (r.fx) out.push(0xc0 | effect(r.fx));
      if (r.i !== undefined) out.push(0xa0 | r.i);
      // A duration byte holds for the following events; its bit 4 ties them.
      if (first || tied !== Boolean(r.tie)) out.push(0x80 | (r.tie ? 0x10 : 0));
      first = false;
      tied = Boolean(r.tie);
      if (r.n === "off") sounding = false;
      else if (r.n !== undefined) sounding = true;
      const note = r.n === "off" ? 0 : r.n === "on" ? 0x7e : r.n === undefined ? (sounding ? 0x7e : 0) : r.n;
      if (typeof r.n === "number" && (r.n < 1 || r.n > 0x6f)) unsupported("the note is outside the range");
      out.push(note);
    }
    out.push(0x7f);
    if (out.length > music.sequenceSize) unsupported("the packed sequence does not fit");
    const address = music.sequence0 + p * music.sequenceSize;
    write(music.sequenceLow + p, [address & 255]);
    write(music.sequenceHigh + p, [address >> 8]);
    write(address, out);
  });
  song.voices.forEach((entries, v) => {
    const out = [];
    let transpose, loopAt = 0;
    for (const [at, e] of entries.entries()) {
      const t = e.t ?? 0;
      if (at === song.loops[v]) loopAt = out.length;
      if (t !== transpose || at === song.loops[v]) out.push(0xa0 + t);
      transpose = t;
      out.push(e.p);
    }
    out.push(0xff, loopAt);
    if (out.length > music.orderSize) unsupported("the order list does not fit");
    const address = music.order1 + v * music.orderSize;
    write(music.orderLow + v, [address & 255]);
    write(music.orderHigh + v, [address >> 8]);
    write(address, out);
  });
  const tempo = Array.isArray(song.tempo) ? song.tempo : [song.tempo];
  // The player uses one call more per row than the table says.
  [...tempo.map((v) => v - 1), 0x7f].forEach((v, at) => cell("Tempo", at, [v]));
  cell("Init", 0, [0, 0x0f]);
  // A test can change table cells that a definition has no form for.
  song.patch?.(cell);
  const out = new Uint8Array(2 + end - load);
  out.set([load & 255, load >> 8]);
  out.set(memory.subarray(load, end), 2);
  return Buffer.from(out);
}
