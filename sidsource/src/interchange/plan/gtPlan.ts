// Plans a GoatTracker song from what a score plays: for each row the note, the instrument and the command whose tables give the
// registers of the score, call by call, in a model of the player. Programs are shared by all notes that they fit.
import { GT, type GtInstrument } from "../goattracker.js";
import type { ExportedInstrument, ExportedNote, ExportedVoice } from "../events.js";
import { JUMP, type FilterState, type Program, type PulseState, type Row, type WaveState } from "./gtPlayer.js";
import { copyWave, filterErrors, noteOf, planFilter, planPulse, planWave, pulseErrors, startWave, waveErrors, type FilterTarget, type PulseRun, type Tie, type WaveRun, type Weight } from "./gtPrograms.js";
import { sameFreq, voiceTarget, type VoiceTarget } from "./target.js";

export type RowForm = "song" | "pattern" | "note";

export interface PlanInput {
  voices: Array<{ voice: ExportedVoice; channel: number }>;
  instruments: ReadonlyMap<number, ExportedInstrument>;
  registers: readonly Uint8Array[];
  /** The calls at which the rows start, and the end of the last one. */
  starts: readonly number[];
  callOf(seconds: number): number;
  multiplier: number;
  /** Rows that start a pattern. */
  patternStarts: ReadonlySet<number>;
  /** The part of the wave table for the instruments; the rest is for commands inside notes. */
  share: number;
  /** Whether changes at a fixed time after the attack go into the wave program of the instrument. */
  absorb: boolean;
  /** For each voice: rows of one length for the whole song, for each pattern, or for each note. */
  ownRows: readonly RowForm[];
}

export interface Differences { control: number; freq: number; envelope: number; width: number; filter: number }
export interface Plan {
  /** The rows of each voice, and its rows at which the patterns start. */
  rows: Uint8Array[]; chunks: number[][]; instruments: GtInstrument[]; used: number; ltable: Uint8Array[]; rtable: Uint8Array[]; restart: number; gateTimer: number;
  differences: Differences; total: number; lengths: number[];
  /** The first places of each kind of difference: voice, call. */
  places: Array<{ kind: keyof Differences; voice: number; call: number; calls: number }>;
}

const MAX_ROWS = GT.MAX_TABLELEN;

/** A table that holds each program once. */
class Pool {
  readonly programs: Array<{ program: Program; at: number }> = [];
  private readonly known = new Map<string, number>();
  length = 0;
  fits(program: Program): boolean { return this.known.has(JSON.stringify(program)) || this.length + program.length <= MAX_ROWS; }
  add(program: Program): number {
    const key = JSON.stringify(program), known = this.known.get(key);
    if (known !== undefined) return known;
    const at = this.length + 1;
    this.length += program.length;
    this.known.set(key, at); this.programs.push({ program, at });
    return at;
  }
}

const mode = (values: number[]): number | undefined => {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
};

interface Segment {
  /** The call at which the row starts and the gate of the player opens, and the call at which the gate of the score opens. */
  from: number; heard: number; to: number; row: number; endRow: number; note: number; instrument: number | undefined;
  /** Calls at which the score changes the note: `set`, slides, the release. Ties with their pitch are apart. */
  events: number[]; ties: Map<number, Tie>;
  /** How many calls before the next attack the gate closes, and whether it closes without the envelope of the hard restart. */
  gate: number; soft: boolean; pulseSpan: number; restarts: boolean;
}

/** The start of the rows in the registers: the shift by which most attacks of the score fall on a gate that opens. */
export function rowOffset(input: Pick<PlanInput, "voices" | "registers" | "callOf">): number {
  let best = 1, most = -1;
  for (let shift = -2; shift <= 24; shift++) {
    let hits = 0;
    for (const { voice, channel } of input.voices) for (const note of voice.notes) {
      const c = input.callOf(note.on.time) + shift, r = (channel % 3) * 7 + 4;
      if (c > 0 && input.registers[c] && input.registers[c]![r]! & 1 && !(input.registers[c - 1]![r]! & 1)) hits++;
    }
    if (hits > most) { most = hits; best = shift; }
  }
  return best;
}

interface Group { notes: number; errors(program: Program | undefined, limit: number): number; plan(weight: Weight): { program: Row[]; errors: number } }

/** Chooses the programs that take away the most differences for each table row, until the rows are used. */
function choose(groups: Group[], pool: Pool, rows: number, weights: number[]): void {
  const found = new Map<string, Row[]>();
  for (const g of groups) for (const w of weights) { const { program } = g.plan({ notes: g.notes, row: w }); if (program.length > 1) found.set(JSON.stringify(program), program); }
  const candidates = [...found.values()], now = groups.map((g) => g.errors(undefined, Infinity));
  const errors = candidates.map((program) => groups.map((g, k) => g.errors(program, now[k]!)));
  const open = new Set(candidates.keys());
  while (open.size) {
    let best = -1, rate = 0;
    for (const c of open) {
      if (pool.length + candidates[c]!.length > rows) { open.delete(c); continue; }
      let gain = 0;
      for (let k = 0; k < groups.length; k++) { const d = now[k]! - errors[c]![k]!; if (d > 0) gain += d * groups[k]!.notes; }
      if (gain <= 0) { open.delete(c); continue; }
      if (gain / candidates[c]!.length > rate) { rate = gain / candidates[c]!.length; best = c; }
    }
    if (best < 0) return;
    pool.add(candidates[best]!); open.delete(best);
    for (let k = 0; k < groups.length; k++) now[k] = Math.min(now[k]!, errors[best]![k]!);
  }
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export function planGoatTracker(input: PlanInput): Plan {
  const { registers } = input, offset = rowOffset(input), baseRows = input.starts.length - 1;
  const base = input.starts.map((s) => s + offset), end = Math.min(registers.length, base[baseRows]!);
  const nearest = (c: number): number => { let lo = 0, hi = baseRows; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (base[mid]! <= c) lo = mid; else hi = mid - 1; } return lo < baseRows && base[lo + 1]! - c < c - base[lo]! ? lo + 1 : lo; };
  const targets = [0, 1, 2].map((v) => voiceTarget(registers, v));
  const baseLengths = input.starts.slice(1).map((s, k) => s - input.starts[k]!), minRow = Math.min(...baseLengths);
  const longestGate = Math.min(minRow - 1, 6 * input.multiplier - 1);

  // The gate closes a fixed number of calls before an attack, with the envelope of the hard restart.
  const attacks = targets.map((t) => { const out: number[] = []; for (let c = Math.max(1, base[0]! - 1); c < end; c++) if (t.control[c]! & 1 && !(t.control[c - 1]! & 1)) out.push(c); return out; });
  const leadOf = (t: VoiceTarget, c: number): { calls: number; envelope?: number } => {
    let lead = 1; while (!(t.control[c - lead - 1]! & 1) && lead < 64) lead++;
    const envelope = (t.ad[c - 1]! << 8) | t.sr[c - 1]!, same = (k: number) => ((t.ad[c - k]! << 8) | t.sr[c - k]!) === envelope;
    let held = 1; while (held < lead && same(held + 1)) held++;
    return same(held + 1) ? { calls: lead } : { calls: held, envelope };
  };
  const leads = targets.flatMap((t, v) => attacks[v]!.slice(1).map((c) => leadOf(t, c)));
  const gateTimer = Math.max(1, Math.min(mode(leads.map((l) => l.calls)) ?? 2, longestGate));
  const restart = mode(leads.flatMap((l) => (l.envelope === undefined ? [] : [l.envelope]))) ?? 0x0f00;

  // The notes of each voice as segments from attack to attack, on the rows of the whole song.
  const noteRows = targets.map((_, v) => { const at = new Map<number, ExportedNote>(); for (const { voice, channel } of input.voices) if (channel % 3 === v) for (const n of voice.notes) { const r = nearest(input.callOf(n.on.time) + offset); if (!at.has(r)) at.set(r, n); } return at; });
  const placed = attacks.map((list) => list.map((c) => ({ c, row: nearest(c) })).filter((x, i, a) => i === 0 || x.row > a[i - 1]!.row));
  const changes = placed.map((list, v) => list.map(({ row }, i) => {
    const endRow = list[i + 1]?.row ?? baseRows, out = new Set<number>(), notes = noteRows[v]!;
    const mark = (seconds: number) => { const r = nearest(input.callOf(seconds) + offset); if (r > row && r < endRow) out.add(r); };
    for (let r = row; r < endRow; r++) { const n = notes.get(r); if (!n) continue; if (r > row) out.add(r); mark((n.release ?? n.off).time); for (const x of [...n.effects?.sets ?? [], ...n.effects?.slides ?? []]) mark(n.on.time + x.seconds); }
    return out;
  }));

  // A change that comes the same time after the attack in many notes of an instrument, as a release does, is a part of its wave program.
  if (input.absorb) {
    const places = new Map<string, number>(), nameOf = (v: number, row: number, r: number) => `${noteRows[v]!.get(row)?.instrument}:${base[r]! - base[row]!}`;
    const each = (visit: (v: number, row: number, set: Set<number>, r: number) => void) => placed.forEach((list, v) => list.forEach(({ row }, i) => { for (const r of [...changes[v]![i]!]) if (!noteRows[v]!.has(r)) visit(v, row, changes[v]![i]!, r); }));
    each((v, row, _, r) => places.set(nameOf(v, row, r), (places.get(nameOf(v, row, r)) ?? 0) + 1));
    each((v, row, set, r) => { if (places.get(nameOf(v, row, r))! >= 4) set.delete(r); });
  }

  // A pattern whose notes and changes all lie on longer rows gets them, with a tempo of its own: the player leaves out the pulse table
  // in one call of each row, and longer rows leave it out less often.
  const chunks = [...input.patternStarts].sort((a, b) => a - b).map((from, k, list) => ({ from, to: list[k + 1] ?? baseRows }));
  const shape = placed.map((list, v) => {
    const used = new Set([...list.map((x) => x.row), ...changes[v]!.flatMap((set) => [...set])]), rowsOf: number[] = [];
    for (const { from, to } of chunks) {
      if (input.ownRows[v] === "note") {
        // A row lasts until the next note or change of the voice. A row with a change has no room for a tempo command, so it keeps the
        // length of the row before it, and the tempo changes on the empty row after it.
        const starts = new Set(list.map((x) => x.row));
        let before = 0;
        for (let r = from; r < to;) {
          let next = r + 1; while (next < to && !used.has(next) && base[next + 1]! - base[r]! <= 126) next++;
          if (before && used.has(r) && !starts.has(r)) for (let n = r + 1; n < next; n++) if (base[n]! - base[r]! === before) { next = n; break; }
          before = base[next]! - base[r]!; rowsOf.push(r); r = next;
        }
        continue;
      }
      let step = 0;
      for (let r = from; r < to; r++) if (used.has(r)) step = gcd(r - from, step);
      step = Math.min(step || to - from, to - from);
      // All rows have the same length; the last one ends with the pattern.
      const fits = (g: number): boolean => { const first = base[Math.min(to, from + g)]! - base[from]!; for (let r = from; r + g <= to; r += g) if (base[r + g]! - base[r]! !== first) return false; return first < 127; };
      while (step > 1 && (input.ownRows[v] === "song" || !fits(step))) { let d = 2; while (step % d) d++; step /= d; }
      for (let r = from; r < to; r += step) rowsOf.push(r);
    }
    return { rows: rowsOf, at: new Map(rowsOf.map((r, k) => [r, k])) };
  });
  const grids = shape.map(({ rows }) => [...rows, baseRows].map((r) => base[r]!));
  const own = shape.some(({ rows }) => rows.length !== shape[0]!.rows.length || rows.some((r, k) => r !== shape[0]!.rows[k]));
  const chunkRows = shape.map(({ at }) => chunks.map(({ from }) => at.get(from)!));

  const waves = new Pool(), pulses = new Pool(), filters = new Pool();
  const differences: Differences = { control: 0, freq: 0, envelope: 0, width: 0, filter: 0 };
  const places: Plan["places"] = [];
  const differ = (kind: keyof Differences, voice: number, at: number, calls: number) => { if (calls) { differences[kind] += calls; places.push({ kind, voice, call: at, calls }); } };
  const data = grids.map((g) => { const d = new Uint8Array((g.length - 1) * 4); for (let r = 0; r < g.length - 1; r++) d[r * 4] = GT.REST; return d; });
  const free = (v: number, r: number): boolean => data[v]![r * 4 + 2] === 0;
  const command = (v: number, r: number, cmd: number, value: number): void => { data[v]![r * 4 + 2] = cmd; data[v]![r * 4 + 3] = value; };
  const speeds = new Map<number, number>();
  const ltable = [0, 1, 2, 3].map(() => new Uint8Array(GT.MAX_TABLELEN)), rtable = [0, 1, 2, 3].map(() => new Uint8Array(GT.MAX_TABLELEN));
  const speedOf = (value: number): number => { let i = speeds.get(value); if (i === undefined) { i = Math.min(MAX_ROWS, speeds.size + 1); speeds.set(value, i); ltable[3]![i - 1] = value >> 8; rtable[3]![i - 1] = value & 0xff; } return i; };
  // Tempo: for all voices in one that has no other use for the command of the row, or for each voice when their rows differ.
  const busy = changes.map((list) => new Set(list.flatMap((set) => [...set])));
  (own ? [0, 1, 2] : [0]).forEach((v) => {
    const lengths = grids[v]!.slice(1).map((c, k) => c - grids[v]![k]!);
    if (!own && lengths.length > 2 && lengths[0] !== lengths[1] && lengths.every((n, r) => n === lengths[r % 2])) command(0, 0, GT.CMD_FUNKTEMPO, speedOf((lengths[0]! << 8) | lengths[1]!));
    else lengths.forEach((n, r) => { const change = r === 0 || n !== lengths[r - 1]; if (change || (own && new Set(lengths).size > 1 && chunkRows[v]!.includes(r))) command(own ? v : [0, 1, 2].find((x) => !busy[x]!.has(shape[0]!.rows[r]!)) ?? 0, r, GT.CMD_SETTEMPO, n | (own ? 0x80 : 0)); });
  });

  const segments: Segment[][] = placed.map((list, v) => {
    const t = targets[v]!, { rows: mine, at } = shape[v]!;
    let pitch = 48, instrument: number | undefined;
    return list.map(({ c, row }, i) => {
      const next = list[i + 1], to = next ? base[next.row]! : end, event = noteRows[v]!.get(row);
      if (event) { pitch = event.pitch - 12; instrument = event.instrument; } else for (let k = c + 1; k < to; k++) if (t.control[k]! & 0xf0) { const n = noteOf(t.freq[k]!); if (n > 0) pitch = n; break; }
      const ties = new Map<number, Tie>();
      for (const r of changes[v]![i]!) { const n = noteRows[v]!.get(r); if (n) ties.set(base[r]!, { note: Math.max(0, Math.min(95, n.pitch - 12)), until: Math.min(to, base[mine[at.get(r)! + 1] ?? baseRows]!) }); }
      const others = [...changes[v]![i]!].map((r) => base[r]!).filter((x) => !ties.has(x)).sort((a, b) => a - b);
      let gate = gateTimer, soft = false;
      if (next) { const lead = leadOf(t, next.c); if (lead.envelope !== undefined || lead.calls <= 3) gate = Math.max(1, Math.min(lead.calls, longestGate)); 
        // The instrument of the next note closes the gate with the envelope of the hard restart or without it, whichever is nearer.
        const wanted = (t.ad[next.c - 1]! << 8) | t.sr[next.c - 1]!, held = (t.ad[next.c - lead.calls - 1]! << 8) | t.sr[next.c - lead.calls - 1]!;
        const off = (e: number) => Number(e >> 8 !== wanted >> 8) + Number((e & 255) !== (wanted & 255));
        soft = off(held) < off(restart) || (lead.envelope === undefined && off(held) === 0);
      }
      const program = instrument === undefined ? undefined : input.instruments.get(instrument)?.program;
      return { from: base[row]!, heard: c, to, row: at.get(row)!, endRow: next ? at.get(next.row)! : mine.length, note: Math.max(0, Math.min(95, pitch)), instrument, events: others, ties, gate, soft, pulseSpan: to, restarts: program?.pulse ? program.pulse.reset : true };
    });
  });
  for (const list of segments) for (let i = list.length - 1; i >= 0; i--) if (list[i + 1] && !list[i + 1]!.restarts) list[i]!.pulseSpan = list[i + 1]!.pulseSpan;

  // A note of a wave program that is the same for different pitches of its instrument is written as an absolute note.
  const sounded = new Map<string, Set<number>>();
  segments.forEach((list, v) => { for (const s of list) for (let c = s.from + 1; c < Math.min(s.to, s.from + 64); c++) if (targets[v]!.control[c]! & 0xf0) { const key = `${s.instrument}:${c - s.from}:${noteOf(targets[v]!.freq[c]!)}`; (sounded.get(key) ?? sounded.set(key, new Set()).get(key)!).add(s.note); } });
  const absoluteIn = (s: Segment, v: number) => (c: number): boolean => c - s.from < 64 && (sounded.get(`${s.instrument}:${c - s.from}:${noteOf(targets[v]!.freq[c]!)}`)?.size ?? 0) > 1;

  const skips = segments.map((list, v) => {
    const out = new Set<number>([...input.patternStarts].map((r) => base[r]!)), g = grids[v]!;
    for (const s of list) { out.add(s.from); for (let r = s.row; r < s.endRow; r++) out.add(g[r + 1]! - s.gate); }
    return out;
  });
  const pulseRun = (v: number, from: number, to: number): PulseRun => ({ target: targets[v]!, from, to, skipped: (c) => skips[v]!.has(c) });
  const waveRun = (v: number, s: Segment, from: number, to: number): WaveRun => ({ target: targets[v]!, from, to, restart: s.to >= end ? Infinity : s.to - s.gate, envelope: true, ...(s.ties.size ? { ties: s.ties } : {}) });
  const opening = (v: number, s: Segment, freq: number): WaveState => ({ program: undefined, row: 0, waited: 0, wave: targets[v]!.control[s.heard]!, freq, note: s.note, ad: targets[v]!.ad[s.heard]!, sr: targets[v]!.sr[s.heard]! });
  const UNKNOWN = -0x20000;
  const firstEnd = (s: Segment): number => s.events[0] ?? s.to;
  const heard = (v: number, from: number, to: number): boolean => { for (let c = from; c < to; c++) if (targets[v]!.control[c]! & 0x40) return true; return false; };

  // Notes that play the same calls are planned once and count as often as they occur.
  const all = segments.flatMap((list, v) => list.map((s) => ({ s, v })));
  const grouped = (key: (s: Segment, v: number) => string, list: typeof all, make: (s: Segment, v: number) => Omit<Group, "notes">): Group[] => {
    const groups = new Map<string, Group>();
    for (const { s, v } of list) { const k = key(s, v), g = groups.get(k); if (g) g.notes++; else groups.set(k, { ...make(s, v), notes: 1 }); }
    return [...groups.values()];
  };
  choose(grouped((s, v) => {
    const t = targets[v]!; let k = `${s.gate}`, note = s.note;
    for (let c = s.from + 1; c < firstEnd(s); c++) { const tie = s.ties.get(c); if (tie) { note = tie.note; k += "t"; } const n = noteOf(t.freq[c]!); k += `,${t.control[c]!}${t.control[c]! & 0xf0 ? `:${n < 0 ? t.freq[c]! : n - note}` : ""}`; if (t.ad[c] !== t.ad[c - 1] || t.sr[c] !== t.sr[c - 1]) k += `e${t.ad[c]!}.${t.sr[c]!}`; }
    return k;
  }, all.filter(({ s }) => firstEnd(s) > s.from + 1), (s, v) => {
    const run = waveRun(v, s, s.from + 1, firstEnd(s)), state = opening(v, s, UNKNOWN);
    return { errors: (program, limit) => waveErrors(program ? startWave(state, program) : copyWave(state), run, limit), plan: (w) => planWave(state, run, s.ties.size > 0, absoluteIn(s, v), w) };
  }), waves, Math.round(MAX_ROWS * input.share), [0, 1, 4, 16]);
  choose(grouped((s, v) => { const t = targets[v]!; let k = `${s.gate}`; for (let c = s.from + 1; c < s.pulseSpan; c++) k += t.control[c]! & 0x40 ? `,${t.width[c]!}` : ","; return k; },
    all.filter(({ s, v }) => s.restarts && heard(v, s.from + 1, s.pulseSpan)), (s, v) => {
      const run = pulseRun(v, s.from + 1, s.pulseSpan);
      return { errors: (program, limit) => pulseErrors({ program, row: 0, left: 0, width: 0 }, run, limit), plan: (w) => planPulse(run, 48, w) };
    }), pulses, Math.round(MAX_ROWS * Math.max(0.9, input.share)), [0, 1, 4, 16]);
  const bestWave = (state: WaveState, run: WaveRun, limit: number): { errors: number; program?: Program; at?: number } => {
    let best: { errors: number; program?: Program; at?: number } = { errors: limit };
    for (const p of waves.programs) { const errors = waveErrors(startWave(state, p.program), run, best.errors - 1); if (errors < best.errors) { best = { errors, program: p.program, at: p.at }; if (!errors) break; } }
    return best;
  };
  const bestPulse = (run: PulseRun, limit: number): { errors: number; program?: Program; at?: number } => {
    let best: { errors: number; program?: Program; at?: number } = { errors: limit };
    for (const p of pulses.programs) { const errors = pulseErrors({ program: p.program, row: 0, left: 0, width: 0 }, run, best.errors - 1); if (errors < best.errors) { best = { errors, program: p.program, at: p.at }; if (!errors) break; } }
    return best;
  };

  // Then the rows in the order of the song.
  interface Attack { ad: number; sr: number; first: number; wave: number; pulse: number; filter: number; gate: number; v: number; row: number; at: number; name: string }
  const attackList: Attack[] = [], economy = 1;
  segments.forEach((list, v) => {
    const t = targets[v]!, call = grids[v]!;
    let freq = 0, pulse: PulseState = { program: undefined, row: 0, left: 0, width: 0 }, soft = false;
    for (const s of list) {
      const c0 = s.from, run = waveRun(v, s, c0 + 1, firstEnd(s));
      if (t.control[c0]! & 0xf0 && !sameFreq(t.freq[c0]!, freq)) differ("freq", v, c0, 1);
      if (t.control[c0] !== t.control[s.heard]) differ("control", v, c0, 1);
      let state = opening(v, s, freq);
      const wave = bestWave(state, run, Infinity);
      if (wave.program) state = startWave(state, wave.program);
      // Pulse: the running program, when it fits, else one of the pool.
      const span = pulseRun(v, c0 + 1, s.to), running = pulseErrors({ ...pulse }, span);
      let pulseAt = 0;
      if (running && heard(v, span.from, span.to)) { const other = bestPulse(span, running); if (other.program) { pulseAt = other.at!; pulse = { program: other.program, row: 0, left: 0, width: pulse.width }; } }
      // Without the envelope of the hard restart the instrument closes the gate alone.
      attackList.push({ ad: state.ad, sr: state.sr, first: state.wave, wave: wave.at ?? 0, pulse: pulseAt, filter: 0, gate: s.gate | (soft ? 0x80 : 0), v, row: s.row, at: c0, name: input.instruments.get(s.instrument ?? -1)?.name ?? "" });
      data[v]![s.row * 4] = s.note + GT.FIRSTNOTE;
      soft = s.soft;
      let at = c0 + 1;
      // A tie row that got another command keeps the note before it.
      const taken = new Map(s.ties);
      const runOf = (from: number, to: number): WaveRun => ({ ...waveRun(v, s, from, to), ties: taken });
      const advance = (to: number) => {
        waveErrors(state, runOf(at, to), Infinity, (c, kind) => differ(kind, v, c, 1));
        differ("width", v, at, pulseErrors(pulse, pulseRun(v, at, to)));
        at = to;
      };
      for (let r = s.row + 1; r < s.endRow; r++) {
        const R = call[r]!;
        if (R < at || R >= s.to) continue;
        advance(R);
        const next = s.events.find((e) => e > R), H = Math.min(s.to, next ?? s.to), nextRow = Math.min(s.to, call[r + 1]!), tie = s.ties.get(R), isFree = free(v, r);
        interface Choice { errors: number; apply: () => void }
        let best: Choice;
        let first = Infinity;
        const measure = (from: WaveState, limit: number, note?: (c: number) => void) => waveErrors(copyWave(from), runOf(R, H), limit, note);
        if (tie && isFree) best = { errors: measure(state, Infinity, (c) => { first = Math.min(first, c); }), apply: () => { data[v]![r * 4] = tie.note + GT.FIRSTNOTE; command(v, r, GT.CMD_TONEPORTA, 0); } };
        else { if (tie) taken.delete(R); best = { errors: measure(state, Infinity, (c) => { first = Math.min(first, c); }), apply: () => undefined }; }
        if (isFree && first < nextRow) {
          const withTie = taken.get(R);
          taken.delete(R);
          const offer = (errors: number, apply: () => void, gain = 1) => { if (errors <= best.errors - gain) best = { errors, apply: () => { taken.delete(R); apply(); } }; };
          const changed = (patch: Partial<WaveState>, cmd: number, value: number) => { const s2 = { ...state, ...patch }; offer(measure(s2, best.errors), () => { state = s2; command(v, r, cmd, value); }); };
          if (state.wave !== t.control[R]) changed({ wave: t.control[R]! }, GT.CMD_SETWAVE, t.control[R]!);
          if (state.ad !== t.ad[R]) changed({ ad: t.ad[R]! }, GT.CMD_SETAD, t.ad[R]!);
          if (state.sr !== t.sr[R]) changed({ sr: t.sr[R]! }, GT.CMD_SETSR, t.sr[R]!);
          if (best.errors) {
            const here = runOf(R, H), known = bestWave(state, here, best.errors);
            if (known.program) offer(known.errors, () => { state = startWave(state, known.program!); command(v, r, GT.CMD_SETWAVEPTR, known.at!); });
            if (best.errors) {
              const made = planWave(state, here, [...taken.keys()].some((c) => c > R), () => false, { notes: 1, row: economy / 4 });
              if (waves.fits(made.program)) offer(made.errors, () => { const index = waves.add(made.program); state = startWave(state, made.program); command(v, r, GT.CMD_SETWAVEPTR, index); }, 1 + made.program.length * economy / 4);
            }
          }
          if (withTie) taken.set(R, withTie);
        }
        best.apply();
        if (free(v, r)) {
          const rest = pulseRun(v, R, s.to), now = pulseErrors({ ...pulse }, rest), soon = pulseErrors({ ...pulse }, pulseRun(v, R, nextRow));
          if (now > 3 && soon) {
            const known = bestPulse(rest, now), made = known.errors ? planPulse(rest, 16, { notes: 1, row: economy }) : undefined;
            const use = made && made.errors < known.errors - 2 - made.program.length * economy && pulses.fits(made.program) ? { program: made.program as Program, at: pulses.add(made.program) } : known.errors < now - 2 ? known : undefined;
            if (use?.program) { pulse = { program: use.program, row: 0, left: 0, width: pulse.width }; command(v, r, GT.CMD_SETPULSEPTR, use.at!); }
          }
        }
      }
      if (at < s.to) advance(s.to);
      freq = state.freq;
    }
  });

  // Instruments: one for each sound. Above the limit the rarest sounds become another instrument and a command on the row of the note.
  const fields = ["wave", "pulse", "ad", "sr"] as const, commandOf = { wave: GT.CMD_SETWAVEPTR, pulse: GT.CMD_SETPULSEPTR, ad: GT.CMD_SETAD, sr: GT.CMD_SETSR };
  const soundKey = (a: Attack): string => [a.ad, a.sr, a.first, a.wave, a.pulse, a.gate].join();
  const sounds = new Map<string, Attack[]>();
  for (const a of attackList) { const k = soundKey(a), g = sounds.get(k); if (g) g.push(a); else sounds.set(k, [a]); }
  for (const strict of [true, false]) for (const [key, list] of [...sounds].sort((a, b) => a[1].length - b[1].length)) {
    if (sounds.size <= GT.MAX_INSTR - 4) break;
    let best: { into: Attack[]; field?: (typeof fields)[number]; cost: number } | undefined;
    for (const [other, into] of sounds) {
      if (other === key) continue;
      const a = list[0]!, b = into[0]!, different = fields.filter((f) => a[f] !== b[f]);
      if (a.first !== b.first || a.gate !== b.gate) { if (strict) continue; }
      const one = a.first === b.first && a.gate === b.gate && different.length === 1 && a[different[0]!] !== 0 && list.every((x) => free(x.v, x.row));
      if (strict && !one) continue;
      const cost = one ? 0 : list.length * (different.reduce((n, f) => n + ({ wave: 8, pulse: 4, ad: 4, sr: 4 })[f], 0) + (a.first !== b.first ? 1 : 0) + (a.gate !== b.gate ? 2 : 0));
      if (!best || cost < best.cost) best = { into, ...(one ? { field: different[0]! } : {}), cost };
      if (!cost) break;
    }
    if (!best) continue;
    const { into, field, cost } = best, b = into[0]!;
    for (const a of list) {
      if (field) command(a.v, a.row, commandOf[field], a[field]);
      if (cost) differ("envelope", a.v, a.at, cost / list.length);
      Object.assign(a, { ad: b.ad, sr: b.sr, first: b.first, wave: b.wave, pulse: b.pulse, gate: b.gate });
      into.push(a);
    }
    sounds.delete(key);
  }

  // The filter belongs to all voices: a command in any free column, one row before the change, or the instrument of a note.
  const filter: FilterTarget = { cutoff: registers.map((s) => (s[21]! & 7) | (s[22]! << 3)), control: registers.map((s) => s[23]!), type: registers.map((s) => s[24]! & 0x70) };
  const slots = grids.flatMap((g, v) => g.slice(0, -1).map((c, r) => ({ c, v, r }))).sort((a, b) => a.c - b.c || b.v - a.v);
  const times = [...new Set(slots.map((x) => x.c))];
  const points = new Set<number>();
  segments.forEach((list) => { for (const s of list) if (s.instrument !== undefined && input.instruments.get(s.instrument)?.program?.filter) { const k = times.indexOf(s.from); points.add(times[Math.max(0, k - 1)]!); } });
  const sorted = [...points].sort((a, b) => a - b);
  let state: FilterState = { program: undefined, row: 0, left: 0, cutoff: 0, control: 0, type: 0 }, slot = 0;
  times.forEach((time, k) => {
    const from = time + 1, to = Math.min(end, (times[k + 1] ?? end) + 1), here = [] as typeof slots;
    while (slots[slot]?.c === time) here.push(slots[slot++]!);
    if (from >= end) return;
    if (filterErrors({ ...state }, { target: filter, from, to })) {
      const column = here.find((x) => free(x.v, x.r)), note = column ? undefined : attackList.find((a) => a.at === time);
      if (column || note) {
        const run = { target: filter, from, to: Math.min(end, (sorted.find((p) => p > time) ?? end) + 1) };
        let best: { errors: number; program?: Program; at?: number } = { errors: filterErrors({ ...state }, run) };
        for (const p of filters.programs) { const errors = filterErrors({ ...state, program: p.program, row: 0, left: 0 }, run, best.errors - 1); if (errors < best.errors) best = { errors, program: p.program, at: p.at }; }
        if (best.errors) { const made = planFilter(state, run, 40); if (made.errors < best.errors && filters.fits(made.program)) best = { errors: made.errors, program: made.program, at: filters.add(made.program) }; }
        if (best.program) {
          state = { ...state, program: best.program, row: 0, left: 0 };
          if (column) command(column.v, column.r, GT.CMD_SETFILTERPTR, best.at!); else note!.filter = best.at!;
        }
      }
    }
    differ("filter", 0, time, filterErrors(state, { target: filter, from, to }));
  });

  // Instruments: one for each sound, in the order of the song.
  const instruments: GtInstrument[] = Array.from({ length: GT.MAX_INSTR }, () => ({ ad: 0, sr: 0, ptr: [0, 0, 0, 0] as GtInstrument["ptr"], vibdelay: 0, gatetimer: 0, firstwave: 0, name: "" }));
  const ids = new Map<string, number>();
  for (const a of attackList.sort((x, y) => x.at - y.at || x.v - y.v)) {
    const key = [a.ad, a.sr, a.first, a.wave, a.pulse, a.filter, a.gate].join();
    let id = ids.get(key);
    if (id === undefined) { id = ids.size + 1; ids.set(key, id); if (id < GT.MAX_INSTR) instruments[id] = { ad: a.ad, sr: a.sr, ptr: [a.wave, a.pulse, a.filter, 0], vibdelay: 0, gatetimer: a.gate, firstwave: a.first, name: a.name.slice(0, GT.MAX_INSTRNAMELEN - 1) }; }
    data[a.v]![a.row * 4 + 1] = Math.min(id, GT.MAX_INSTR - 1);
  }
  [waves, pulses, filters].forEach((pool, k) => { for (const { program, at } of pool.programs) program.forEach(([l, r]: Row, i) => { ltable[k]![at - 1 + i] = l; rtable[k]![at - 1 + i] = l === JUMP && r ? r + at - 1 : k === 0 && (l === 0xf1 || l === 0xf2) ? speedOf(r) : r; }); });
  return { rows: data, chunks: chunkRows, instruments, used: ids.size, ltable, rtable, restart, gateTimer, differences, total: Object.values(differences).reduce((a, b) => a + b, 0), lengths: [waves.length, pulses.length, filters.length, speeds.size], places };
}

/** The rows moved to the calls at which the notes start, for a score whose notes lie beside its even rows (a shuffle). */
export function rowsOnNotes(input: Pick<PlanInput, "voices" | "registers" | "callOf" | "starts">): number[] {
  const offset = rowOffset(input), { starts } = input, rows = starts.length - 1;
  const at = new Map<number, number[]>();
  for (const v of [0, 1, 2]) for (let c = 1; c < input.registers.length; c++) {
    const r = v * 7 + 4;
    if (!(input.registers[c]![r]! & 1) || input.registers[c - 1]![r]! & 1) continue;
    const row = starts.reduce((best, s, k) => (Math.abs(s + offset - c) < Math.abs(starts[best]! + offset - c) ? k : best), 0);
    (at.get(row) ?? at.set(row, []).get(row)!).push(c - offset - starts[row]!);
  }
  const parity = [0, 1].map((p) => mode([...at].filter(([r]) => r % 2 === p).flatMap(([, d]) => d)) ?? 0);
  const moved = starts.map((s, r) => (r === 0 || r === rows ? s : s + (mode(at.get(r) ?? []) ?? parity[r % 2]!)));
  return moved.every((s, r) => r === 0 || s - moved[r - 1]! >= 3) ? moved : [...starts];
}
