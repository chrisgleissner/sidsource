// The registers of a whole song in SIDSource's player, and the comparison of two texts of one song.
import { Cpu6502 } from "6502-toolkit/cpu6502";
import assert from "#test/assert";
import { parseSidFile } from "../../src/sidFile.ts";
import { parseSidSource } from "../../src/sidsource.ts";
import { compileSidSourceBytes } from "../../src/sidSourceOps.ts";
import { arrangeSidSource } from "../../src/sidSourceCompiler.ts";
import { textToMeaning } from "../../src/interchange/text/read.ts";
import { writeText } from "../../src/interchange/text/write.ts";
import { stable } from "../../src/interchange/text/canonical.ts";

/** All SID registers after each call, for one pass of the song and `extra` calls of the next. */
export function registers(text, { extra = 200, limit = 60000, song = 0, read } = {}) {
  const doc = parseSidSource(text, read);
  const sid = parseSidFile(compileSidSourceBytes(doc, { format: "sid" }).bytes);
  const calls = Math.min(limit, Math.ceil(arrangeSidSource(doc).totalFrames) + extra);
  const mem = new Uint8Array(65536);
  mem.set(sid.payload, sid.loadAddress);
  const cpu = new Cpu6502(mem, {});
  const call = (address, a = 0) => {
    mem[0x01ff] = 0xff; mem[0x01fe] = 0xfe;
    Object.assign(cpu, { sp: 0xfd, pc: address, a, x: 0, y: 0 });
    for (let i = 0; cpu.pc !== 0xffff; i++) {
      if (i > 1_000_000) throw new Error("the player does not return");
      cpu.step();
    }
  };
  call(sid.initAddress, song);
  return Array.from({ length: calls }, () => {
    call(sid.playAddress);
    return doc.sids.map(({ address }) => Buffer.from(mem.subarray(address, address + 25)).toString("hex")).join(" ");
  });
}

/** The cycles from the start of a call to the writes of the three control registers. */
export function gates(text) {
  const sid = parseSidFile(compileSidSourceBytes(parseSidSource(text), { format: "sid" }).bytes), mem = new Uint8Array(65536), at = [];
  mem.set(sid.payload, sid.loadAddress);
  const cpu = new Cpu6502(mem, { write: (address) => { if (address === 0xd404 + 7 * at.length) at.push(cpu.cycles); } });
  for (const address of [sid.initAddress, ...Array(20).fill(sid.playAddress)]) {
    mem[0x01ff] = 0xff; mem[0x01fe] = 0xfe; at.length = 0;
    Object.assign(cpu, { sp: 0xfd, pc: address, a: 0, x: 0, y: 0 });
    while (cpu.pc !== 0xffff) cpu.step();
  }
  return at;
}

/** The first call in which the registers differ, or -1. */
export function firstDifference(a, b) {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

/** text > meaning > text > meaning. */
export function roundTrip(text, read) {
  const first = textToMeaning(text, read);
  const written = writeText(first);
  const second = textToMeaning(written.text);
  return { first, second, written };
}

export function assertSame(text, options) {
  const { first, second, written } = roundTrip(text, options?.read);
  assert.equal(stable({ ...second, losses: [] }), stable({ ...first, losses: [] }), written.text);
  assert.equal(firstDifference(registers(text, options), registers(written.text, options)), -1, written.text);
  return written;
}
