// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// The FM chip of an SFX Sound Expander or FM-YAM cartridge (Yamaha YM3526 or YM3812): the address register at $DF40, the
// data register at $DF50. SIDSource scores hold SID voices only, so every operation that reads a tune uses this module to
// say that a tune has an FM part, and analysis, events and MIDI take the FM notes from here.
//
// The engine reports the writes to SIDs only. The writes to the FM chip are captured by rendering a copy of the tune whose
// header places one more SID at $DF40: that SID's registers 0 and 16 are the two ports of the FM chip, and the engine
// traces them with their cycle. The copy does not install the FM chip, so a tune that waits for the chip's timers or reads
// its status register can behave differently in the copy.

import { psidClock, type SidClock, type SidEngine, type SystemRoms, type TraceResult } from "./engine/libsidplayfp.js";
import { WHOLE_TUNE_RECORDS } from "./engine/types.js";
import { irOfTrace } from "./reconstruct/reconstruct.js";
import { leadingCalls } from "./reconstruct/recover.js";
import { fmStoresInImage, parseSidFile, sidOnFmPorts, fmHint } from "./sidFile.js";

export type FmChip = "YM3812" | "YM3526";
export const DEFAULT_FM_CHIP: FmChip = "YM3812";
/** Crystal of the Sound Expander and FM-YAM cartridges. The chip produces one sample every 72 cycles of it. */
export const FM_CLOCK_HZ = 3_579_545;
const FM_SAMPLE_HZ = FM_CLOCK_HZ / 72;
const CLOCK_HZ = { PAL: 985_248, NTSC: 1_022_727 } as const;
/** A tune without the header flag is probed for this long: players clear the chip's registers when they start. */
export const FM_PROBE_SECONDS = 5;
const CAPTURE_SID_BYTE = 0xf4; // $DF40
const ADDRESS_PORT = 0x00, DATA_PORT = 0x10;

export interface FmWrite { cycle: number; register: number; value: number }
export interface FmOperator {
  multiple: number; level: number; keyScaleLevel: number; attack: number; decay: number; sustain: number; release: number;
  tremolo: boolean; vibrato: boolean; sustaining: boolean; keyScaleRate: boolean; waveform: number;
}
export interface FmInstrument { id: number; kind: "melodic" | FmDrum; feedback: number; additive: boolean; operators: FmOperator[] }
export type FmDrum = "bassdrum" | "snare" | "tom" | "cymbal" | "hihat";
export interface FmNote {
  /** Channel 1 to 9. A rhythm instrument plays on channel 7 (bass drum), 8 (hi-hat, snare) or 9 (tom, cymbal). */
  channel: number;
  drum?: FmDrum;
  /** Seconds from the first player call. */
  start: number;
  duration: number;
  /** MIDI number and name of the sounding pitch; for a drum, of the channel's frequency. */
  midi: number;
  note: string;
  frequencyHz: number;
  /** 1 to 127, from the total level of the operator that is heard. */
  velocity: number;
  /** `id` of an entry of `instruments`, as it was at the start of the note. */
  instrument: number;
}
export interface FmStream { channel: number; writes: number }
export interface FmChannelUse { channel: number; noteCount: number; percussionCount: number; lowest?: string; highest?: string }
export interface FmReport {
  /** True when the header of the file asks for the chip (version 5, flag bit 11). */
  flagged: boolean;
  seconds: number;
  /** Writes to the data register within the horizon. */
  registerWrites: number;
  /** Notes of the melodic channels. */
  noteCount: number;
  /** Hits of the five rhythm instruments. */
  percussionCount: number;
  rhythmMode: boolean;
  channels: FmChannelUse[];
  /** Channels that play samples by rewriting their F-number. They have no notes. */
  streams: FmStream[];
  instruments: FmInstrument[];
  notes: FmNote[];
  /** False when the writes could not be captured; `registerWrites` and the notes are then unknown. */
  captured: boolean;
}

/**
 * The facts that other reports state about an FM part, without the note list. `channels` counts the melodic channels and
 * rhythm instruments that play a note.
 */
export interface FmSummary { flagged: boolean; captured: boolean; seconds: number; registerWrites: number; noteCount: number; percussionCount: number; channels: number; streamedChannels: number }
export const fmSummary = (fm: FmReport): FmSummary => ({
  flagged: fm.flagged, captured: fm.captured, seconds: fm.seconds, registerWrites: fm.registerWrites, noteCount: fm.noteCount, percussionCount: fm.percussionCount,
  channels: new Set(fm.notes.map((note) => note.drum ?? String(note.channel))).size, streamedChannels: fm.streams.length,
});

/** The voices of the FM part that play: the name of each, and what it plays from when. */
export function fmVoices(fm: FmReport): Array<{ name: string; detail: string }> {
  const voices = new Map<string, FmNote[]>();
  for (const note of fm.notes) {
    const name = note.drum ? `FM ${note.drum}` : `FM channel ${note.channel}`;
    const notes = voices.get(name);
    if (notes) notes.push(note);
    else voices.set(name, [note]);
  }
  return [
    ...[...voices].map(([name, notes]) => {
      const kind = notes[0]!.drum ? "hit" : "note";
      return { name, detail: `${notes.length} ${kind}${notes.length === 1 ? "" : "s"} from ${notes[0]!.start.toFixed(2)} s` };
    }),
    ...fm.streams.map((stream) => ({ name: `FM channel ${stream.channel}`, detail: "samples" })),
  ];
}

/** The sentence every report of a lost FM part uses. `what` names what does not hold it, for example "the score". */
export function fmLossDetail(fm: FmSummary | FmReport, what: string): string {
  const streamed = "streams" in fm ? fm.streams.length : fm.streamedChannels;
  const facts = fm.captured
    ? `${fm.registerWrites} FM register writes, ${fm.noteCount} FM notes and ${fm.percussionCount} FM drum hits${streamed ? `, and samples through ${streamed} FM channel${streamed === 1 ? "" : "s"},` : ""} in the first ${fm.seconds} s`
    : "the number of FM register writes and notes is unknown";
  return `The tune uses the FM chip of an SFX Sound Expander or FM-YAM at $DF00 (${facts}); ${what} does not have the FM part.`;
}

/** The loss that an operation reports which reads a tune with an FM part and cannot use it. */
export interface FmLoss extends FmSummary { code: "fm.dropped"; severity: "lost"; message: string }
export const fmLoss = (fm: FmSummary | FmReport, what: string): FmLoss => ({
  ...("notes" in fm ? fmSummary(fm) : fm), code: "fm.dropped", severity: "lost", message: fmLossDetail(fm, what),
});

/**
 * The tune with one more SID at $DF40 and without the FM flag, and the number of that SID in the trace. `song` becomes
 * the start song of the copy: selecting a subtune in the engine renumbers the SIDs of its trace.
 */
export function fmCaptureSid(bytes: Uint8Array, song?: number): { sid: Uint8Array; index: number } {
  const file = parseSidFile(bytes);
  // Two SIDs of the tune are kept, which is what a version 4 header can hold beside the capture SID.
  const second = file.sidAddresses[1];
  const lengthTable = file.v5?.songLengthsMs || (file.v5 && ((bytes[0x76]! << 8 | bytes[0x77]!) & 0x400)) ? 4 * file.songs : 0;
  const data = bytes.subarray(file.dataOffset, bytes.length - lengthTable);
  const out = new Uint8Array(0x7c + data.length);
  out.set(bytes.subarray(0, Math.min(file.dataOffset, 0x7c)));
  out.set(data, 0x7c);
  if (song !== undefined) out.set([song >> 8, song & 0xff], 0x10);
  const flags = file.version >= 2 ? (bytes[0x77]! & 0x3f) : 0;
  out.set([0, second === undefined ? 3 : 4, 0, 0x7c], 4);
  out[0x76] = 0;
  out[0x77] = flags;
  if (file.version < 2) out[0x78] = out[0x79] = 0;
  out[0x7a] = second === undefined ? CAPTURE_SID_BYTE : (second >> 4) & 0xff;
  out[0x7b] = second === undefined ? 0 : CAPTURE_SID_BYTE;
  return { sid: out, index: second === undefined ? 1 : 2 };
}

export interface FmCapture {
  writes: FmWrite[];
  /** Cycle of the first player call: the time origin of the notes. */
  originCycle: number;
  /** End of the horizon in cycles. */
  endCycle: number;
  clockHz: number;
}

export interface FmOptions {
  engine: SidEngine;
  song?: number;
  seconds: number;
  clock?: SidClock;
  roms?: SystemRoms;
  signal?: AbortSignal;
  /** Trace cycle that note times count from. Default: the first player call behind the start-up of the player. */
  originCycle?: number;
}

/** Splits the trace of a capture copy into the writes of the FM chip. */
export function fmWritesOfTrace(trace: TraceResult, index: number): FmWrite[] {
  const writes: FmWrite[] = [];
  let address: number | undefined;
  const { records } = trace;
  for (let i = 0; i < records.length; i += 4) {
    if (records[i] !== index) continue;
    if (records[i + 1] === ADDRESS_PORT) address = records[i + 2]!;
    else if (records[i + 1] === DATA_PORT && address !== undefined) writes.push({ cycle: records[i + 3]!, register: address, value: records[i + 2]! });
  }
  return writes;
}

export async function captureFm(bytes: Uint8Array, options: FmOptions): Promise<FmCapture> {
  const copy = fmCaptureSid(bytes, options.song);
  const clock = options.clock ?? psidClock(bytes) ?? "PAL";
  const trace = await options.engine.trace({
    sid: copy.sid, seconds: options.seconds, clock, maxRecords: WHOLE_TUNE_RECORDS,
    ...(options.roms ? { roms: options.roms } : {}), ...(options.signal ? { signal: options.signal } : {}),
  });
  const writes = fmWritesOfTrace(trace, copy.index);
  let originCycle = options.originCycle ?? trace.originCycle;
  if (writes.length && options.originCycle === undefined) {
    const ir = irOfTrace(trace);
    // The call that a reconstruction makes the first row of its score.
    const first = ir.calls[leadingCalls(ir)];
    if (first) originCycle = first.startCycle;
  }
  return { writes, originCycle, endCycle: trace.horizonCycles, clockHz: CLOCK_HZ[trace.clock] };
}

// ---- decoding ------------------------------------------------------------------------------------------------------

/** Frequency multiple of an operator, twice the value, so that 0.5 stays a whole number. */
const MULTIPLE2 = [1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 20, 24, 24, 30, 30];
/** Register offset of the modulator of each channel; the carrier follows three later. */
const MODULATOR = [0, 1, 2, 8, 9, 10, 16, 17, 18];
/** A modulator this weak (in steps of 0.75 dB) leaves the carrier as the pitch. */
const SILENT_MODULATOR = 48;
/** A pitch this far from the note that sounds, in semitones, starts another note while the key stays down. */
const NEW_NOTE_SEMITONES = 0.6;
/** A frequency written this soon after the key belongs to the note's start. */
const START_SETTLE_SECONDS = 0.002;
/**
 * A channel whose F-number is mostly rewritten within this time plays samples through it: no player retunes a note a
 * thousand times a second. At least this many rewrites are needed.
 */
const STREAM_SPACING_SECONDS = 0.001;
const STREAM_LEAST_WRITES = 200;
const DRUMS: Array<{ name: FmDrum; bit: number; channel: number; slots: number[] }> = [
  { name: "bassdrum", bit: 0x10, channel: 6, slots: [16, 19] },
  { name: "snare", bit: 0x08, channel: 7, slots: [20] },
  { name: "tom", bit: 0x04, channel: 8, slots: [18] },
  { name: "cymbal", bit: 0x02, channel: 8, slots: [21] },
  { name: "hihat", bit: 0x01, channel: 7, slots: [17] },
];
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const midiName = (midi: number): string => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;

/** Frequency of a channel from its F-number and block (YM3812 data sheet: F-number = f * 2^(20 - block) / sample rate). */
export const fmChannelHz = (fnumber: number, block: number): number => (fnumber * FM_SAMPLE_HZ) / 2 ** (20 - block);

type OpenNote = { index: number; pitch: number; startCycle: number };

/** Melodic channels that are used for sample playback. Their F-number writes are samples, not pitches. */
function streamsOf(capture: FmCapture): FmStream[] {
  const out: FmStream[] = [];
  for (let channel = 0; channel < 9; channel++) {
    let writes = 0, close = 0, last = -Infinity;
    for (const write of capture.writes) {
      if (write.register !== 0xa0 + channel) continue;
      writes++;
      if (write.cycle - last <= STREAM_SPACING_SECONDS * capture.clockHz) close++;
      last = write.cycle;
    }
    if (close >= STREAM_LEAST_WRITES && close > writes / 2) out.push({ channel: channel + 1, writes });
  }
  return out;
}

/** Turns the register writes into notes, drum hits and instruments. */
export function decodeFm(capture: FmCapture, chip: FmChip = DEFAULT_FM_CHIP): Pick<FmReport, "noteCount" | "percussionCount" | "rhythmMode" | "channels" | "instruments" | "notes" | "streams"> {
  const regs = new Uint8Array(256);
  const notes: FmNote[] = [];
  const instruments: FmInstrument[] = [];
  const known = new Map<string, number>();
  const open = new Map<string, OpenNote>();
  let rhythmMode = false, everRhythm = false;
  const seconds = (cycle: number): number => Math.max(0, (cycle - capture.originCycle) / capture.clockHz);
  const streams = streamsOf(capture);
  const streamed = new Set(streams.map((stream) => stream.channel - 1));

  const operator = (slot: number): FmOperator => {
    const a = regs[0x20 + slot]!, b = regs[0x40 + slot]!, c = regs[0x60 + slot]!, d = regs[0x80 + slot]!;
    return {
      multiple: MULTIPLE2[a & 15]! / 2, level: b & 63, keyScaleLevel: b >> 6, attack: c >> 4, decay: c & 15, sustain: d >> 4, release: d & 15,
      tremolo: (a & 0x80) !== 0, vibrato: (a & 0x40) !== 0, sustaining: (a & 0x20) !== 0, keyScaleRate: (a & 0x10) !== 0,
      waveform: chip === "YM3812" && (regs[0x01]! & 0x20) ? regs[0xe0 + slot]! & 3 : 0,
    };
  };
  const instrumentId = (kind: FmInstrument["kind"], slots: number[], channel: number): number => {
    const value = { kind, feedback: (regs[0xc0 + channel]! >> 1) & 7, additive: (regs[0xc0 + channel]! & 1) !== 0, operators: slots.map(operator) };
    const key = JSON.stringify(value);
    let id = known.get(key);
    if (id === undefined) {
      id = instruments.length + 1;
      known.set(key, id);
      instruments.push({ id, ...value });
    }
    return id;
  };
  /** Sounding frequency as a multiple of the channel's frequency, and the level of the loudest operator that is heard. */
  const voicing = (channel: number): { ratio: number; level: number } | undefined => {
    const m = operator(MODULATOR[channel]!), c = operator(MODULATOR[channel]! + 3);
    const additive = (regs[0xc0 + channel]! & 1) !== 0;
    const carrierHeard = c.attack > 0;
    const modulatorHeard = m.attack > 0 && m.level < (additive ? 63 : SILENT_MODULATOR);
    // In serial (FM) connection only the carrier reaches the output.
    const heard = [carrierHeard ? c : undefined, additive && modulatorHeard ? m : undefined].filter((op): op is FmOperator => !!op);
    if (!heard.length) return undefined;
    const used = [carrierHeard ? c : undefined, modulatorHeard ? m : undefined].filter((op): op is FmOperator => !!op);
    // The period of the sum is the greatest common divisor of the multiples; an operator alone with the rectified sine
    // (waveform 2) repeats twice as often.
    const ratio = used.map((op) => op.multiple * 2).reduce(gcd) / 2 * (used.length === 1 && used[0]!.waveform === 2 ? 2 : 1);
    return { ratio, level: Math.min(...heard.map((op) => op.level)) };
  };
  const channelHz = (channel: number): number => fmChannelHz(((regs[0xb0 + channel]! & 3) << 8) | regs[0xa0 + channel]!, (regs[0xb0 + channel]! >> 2) & 7);
  const semitones = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
  const velocity = (level: number): number => Math.max(1, Math.round(127 * 10 ** (-0.75 * level / 40)));

  const close = (key: string, cycle: number): void => {
    const note = open.get(key);
    if (!note) return;
    open.delete(key);
    notes[note.index]!.duration = round(Math.max(0, seconds(cycle) - notes[note.index]!.start), 4);
  };
  const start = (key: string, cycle: number, note: Omit<FmNote, "start" | "duration" | "note" | "frequencyHz" | "midi">, hz: number): void => {
    const pitch = semitones(hz);
    const midi = Math.max(0, Math.min(127, Math.round(pitch)));
    open.set(key, { index: notes.length, pitch, startCycle: cycle });
    notes.push({ ...note, start: round(seconds(cycle), 4), duration: 0, midi, note: midiName(midi), frequencyHz: round(hz, 2) });
  };
  /** Starts, ends or retunes the melodic note of a channel after a write. */
  const melodic = (channel: number, cycle: number): void => {
    if (streamed.has(channel)) return;
    const key = `c${channel}`;
    const down = (regs[0xb0 + channel]! & 0x20) !== 0 && !(rhythmMode && channel >= 6);
    const sound = down ? voicing(channel) : undefined;
    const hz = sound ? channelHz(channel) * sound.ratio : 0;
    const playing = open.get(key);
    if (!down || !sound || hz <= 0) {
      if (!down) close(key, cycle);
      return;
    }
    const make = (): void => start(key, cycle, { channel: channel + 1, velocity: velocity(sound.level), instrument: instrumentId("melodic", [MODULATOR[channel]!, MODULATOR[channel]! + 3], channel) }, hz);
    if (!playing) return make();
    const pitch = semitones(hz);
    if (Math.abs(pitch - Math.round(playing.pitch)) <= NEW_NOTE_SEMITONES) return;
    if (cycle - playing.startCycle <= START_SETTLE_SECONDS * capture.clockHz) {
      const note = notes[playing.index]!;
      note.midi = Math.max(0, Math.min(127, Math.round(pitch)));
      note.note = midiName(note.midi);
      note.frequencyHz = round(hz, 2);
      playing.pitch = pitch;
      return;
    }
    close(key, cycle);
    make();
  };

  for (const { cycle, register, value } of capture.writes) {
    const before = regs[register]!;
    regs[register] = value;
    if (register >= 0xa0 && register <= 0xa8) melodic(register - 0xa0, cycle);
    else if (register >= 0xb0 && register <= 0xb8) melodic(register - 0xb0, cycle);
    else if (register === 0xbd) {
      const on = (value & 0x20) !== 0;
      const changed = on !== rhythmMode;
      if (changed && on) for (const channel of [6, 7, 8]) close(`c${channel}`, cycle);
      rhythmMode = on;
      everRhythm ||= on;
      const wasOn = (before & 0x20) !== 0;
      for (const drum of DRUMS) {
        const was = wasOn && (before & drum.bit) !== 0, is = on && (value & drum.bit) !== 0;
        if (is && !was) {
          const carrier = operator(drum.slots[drum.slots.length - 1]!);
          const hz = channelHz(drum.channel);
          if (carrier.attack > 0) start(drum.name, cycle, { channel: drum.channel + 1, drum: drum.name, velocity: velocity(carrier.level), instrument: instrumentId(drum.name, drum.slots, drum.channel) }, hz > 0 ? hz : 440);
        } else if (was && !is) close(drum.name, cycle);
      }
      if (changed && !on) for (const channel of [6, 7, 8]) melodic(channel, cycle);
    }
  }
  for (const key of [...open.keys()]) close(key, capture.endCycle);

  const channels: FmChannelUse[] = [];
  for (let channel = 1; channel <= 9; channel++) {
    const own = notes.filter((note) => note.channel === channel);
    if (!own.length) continue;
    const pitched = own.filter((note) => !note.drum).map((note) => note.midi);
    channels.push({
      channel, noteCount: pitched.length, percussionCount: own.length - pitched.length,
      ...(pitched.length ? { lowest: midiName(Math.min(...pitched)), highest: midiName(Math.max(...pitched)) } : {}),
    });
  }
  return { noteCount: notes.filter((n) => !n.drum).length, percussionCount: notes.filter((n) => n.drum).length, rhythmMode: everRhythm, channels, instruments, notes, streams };
}

/**
 * The FM part of a tune within the horizon, or undefined when it has none. A tune with the header flag always has one.
 * A tune without the flag has one when it writes to the data register of the chip; it is probed for the first
 * `FM_PROBE_SECONDS` seconds.
 */
export async function analyzeFm(bytes: Uint8Array, options: FmOptions & { chip?: FmChip }): Promise<FmReport | undefined> {
  return (await readFm(bytes, options))?.report;
}

/** Longest run that looks for a write of an unflagged tune before it is played. */
const PLAY_CHECK_SECONDS = 30;

/**
 * Render option that adds the FM chip for a tune whose header does not ask for it. Only a run that shows a write adds it;
 * the run is made for a tune whose data holds a store to $DF50.
 */
export async function unflaggedFmOption(bytes: Uint8Array, options: FmOptions): Promise<{ forceOpl?: true }> {
  if (fmHint(parseSidFile(bytes)) !== "stores") return {};
  const report = await analyzeFm(bytes, { ...options, seconds: Math.min(options.seconds, PLAY_CHECK_SECONDS) });
  return report ? { forceOpl: true } : {};
}

async function readFm(bytes: Uint8Array, options: FmOptions & { chip?: FmChip }): Promise<{ report: FmReport; capture?: FmCapture } | undefined> {
  const file = parseSidFile(bytes);
  const flagged = file.v5?.fmOpl === true;
  if (!flagged && sidOnFmPorts(file)) return undefined;
  const base = { flagged, seconds: options.seconds };
  let capture: FmCapture;
  try {
    if (!flagged && options.seconds > FM_PROBE_SECONDS) {
      const probe = await captureFm(bytes, { ...options, seconds: FM_PROBE_SECONDS });
      if (!probe.writes.length && !fmStoresInImage(file)) return undefined;
    }
    capture = await captureFm(bytes, options);
  } catch (error) {
    options.signal?.throwIfAborted();
    // Without the capture a flagged tune still has to be named; an unflagged one gives no sign of an FM part.
    if (!flagged) return undefined;
    return { report: { ...base, captured: false, registerWrites: 0, noteCount: 0, percussionCount: 0, rhythmMode: false, channels: [], streams: [], instruments: [], notes: [] } };
  }
  if (!flagged && !capture.writes.length) return undefined;
  return { report: { ...base, captured: true, registerWrites: capture.writes.length, ...decodeFm(capture, options.chip) }, capture };
}

/** Writes that are this close in time are the same write. */
const SAME_WRITE_SECONDS = 0.001;

export interface FmComparison {
  /** The FM part of each side; absent when that side has none. */
  original?: FmSummary;
  replica?: FmSummary;
  /** Both sides write the same values to the same FM registers, in the same order, at the same times. */
  equal: boolean;
  /** Writes that do not agree, counted position by position, plus the writes that only one side has. */
  differingWrites: number;
}

/**
 * Compares the FM parts of two tunes, which a comparison of the SID registers does not see. Undefined when neither has one.
 * A part that could not be captured is never equal.
 */
export async function compareFm(a: { bytes: Uint8Array; song?: number }, b: { bytes: Uint8Array; song?: number }, options: Omit<FmOptions, "song">): Promise<FmComparison | undefined> {
  const clock = options.clock ?? psidClock(a.bytes) ?? "PAL";
  const read = (input: { bytes: Uint8Array; song?: number }) => readFm(input.bytes, { ...options, clock, ...(input.song === undefined ? {} : { song: input.song }) });
  const left = await read(a), right = await read(b);
  if (!left && !right) return undefined;
  const writes = (side: typeof left) => side?.capture?.writes ?? [];
  const [x, y] = [writes(left), writes(right)];
  const time = (side: typeof left, write: FmWrite) => (write.cycle - side!.capture!.originCycle) / side!.capture!.clockHz;
  let differingWrites = Math.abs(x.length - y.length);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i]!, q = y[i]!;
    if (p.register !== q.register || p.value !== q.value || Math.abs(time(left, p) - time(right, q)) > SAME_WRITE_SECONDS) differingWrites++;
  }
  const uncaptured = left?.report.captured === false || right?.report.captured === false;
  return {
    ...(left ? { original: fmSummary(left.report) } : {}), ...(right ? { replica: fmSummary(right.report) } : {}),
    equal: !uncaptured && differingWrites === 0, differingWrites,
  };
}

/** One sentence for a comparison whose FM parts do not agree. `a` and `b` name the two sides. */
export function fmDifferenceDetail(fm: FmComparison, a: string, b: string): string {
  const side = (name: string, part: FmSummary | undefined) => !part ? `${name} has no FM part`
    : part.captured ? `${name} has ${part.registerWrites} FM register writes, ${part.noteCount} FM notes and ${part.percussionCount} FM drum hits`
      : `the FM part of ${name} could not be captured`;
  return `FM chip: ${side(a, fm.original)}; ${side(b, fm.replica)}; ${fm.differingWrites} writes differ in the first ${(fm.original ?? fm.replica)!.seconds} s.`;
}
