// What a score plays: the registers of each call of its own compiled player. An exporter plans its tables and commands so that the
// player of the target tracker gives the same values. Nothing but the score is used.
import type { ParsedSidSource } from "../../sidsource.js";
import { sidSourceFrameRate } from "../../sidSourceCompiler.js";
import { compileSidSourceBytes } from "../../sidSourceOps.js";
import { captureExecution, callWrites, CLOCK_HZ } from "../../verify/native/execution.js";

export const REGISTERS = 25;

/** The registers after each call; call 0 is the one after the init routine. */
export function scoreRegisters(doc: ParsedSidSource, song: number, calls: number, multiplier: number): Uint8Array[] {
  const sid = Buffer.from(compileSidSourceBytes(doc, { format: "sid", loop: true, song }).bytes);
  const word = (at: number) => sid.readUInt16BE(at);
  let data = sid.subarray(word(6)), address = word(8);
  if (!address) { address = data.readUInt16LE(0); data = data.subarray(2); }
  const clock = doc.song.mode === "NTSC" ? "NTSC" as const : "PAL" as const;
  const run = captureExecution({
    bankRegister: 0x35, memory: [{ address, data }], initAddress: word(10), playAddress: word(12), a: 0, x: 0, y: 0, clock,
    cyclesPerCall: Math.round(CLOCK_HZ[clock] / (sidSourceFrameRate(doc.song.mode) * multiplier)), sidAddresses: [0xd400],
  }, { maxCalls: calls });
  const state = new Uint8Array(REGISTERS), list: Uint8Array[] = [];
  for (let call = 0; call <= calls && (call <= run.calls || run.loop); call++) {
    const { from, to } = callWrites(run, call);
    for (let i = from; i < to; i++) if (run.sid[i] === 0) state[run.register[i]!] = run.value[i]!;
    list.push(state.slice());
  }
  return list;
}

/** One voice of the target, call by call. */
export interface VoiceTarget { control: number[]; ad: number[]; sr: number[]; freq: number[]; width: number[] }

export const voiceTarget = (registers: readonly Uint8Array[], voice: number): VoiceTarget => {
  const at = (r: number) => registers.map((s) => s[voice * 7 + r]!);
  const freqLow = at(0), freqHigh = at(1), widthLow = at(2), widthHigh = at(3);
  return { control: at(4), ad: at(5), sr: at(6), freq: freqLow.map((v, i) => v | (freqHigh[i]! << 8)), width: widthLow.map((v, i) => v | ((widthHigh[i]! & 15) << 8)) };
};

/** The bounds of a musically equal value: 2 units or 5 cents of frequency, 16 steps of width or cutoff. */
export const sameFreq = (a: number, b: number): boolean => Math.abs(a - b) <= 2 || (a > 0 && b > 0 && Math.abs(1200 * Math.log2(b / a)) <= 4.9);
export const NEAR = 16;
