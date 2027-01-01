// The registers that SIDSource's player leaves in the SID after each play call, for small scores that are written by hand.
import { Cpu6502 } from "6502-toolkit/cpu6502";
import { parseSidFile } from "../../src/sidFile.ts";
import { parseSidSource } from "../../src/sidsource.ts";
import { compileSidSourceBytes } from "../../src/sidSourceOps.ts";

/** A score of one call per frame whose rows last 8 calls. `voices` lists the pattern entries of voice 1, 2 and 3 as YAML. */
export function score({ instruments, voices, tempo = "{ frames: [8], row: 0.25 }", head = "", player = "soft_start: false", song }) {
  return `sidsource: "1.8"
title: One rule
mode: PAL
tempo: ${tempo}
player: { ${player} }
${head}
instruments:
${Object.entries(instruments).map(([name, fields]) => `  ${name}: { ${fields} }`).join("\n")}
voices:
${voices.map((entries, v) => `  - { id: ${v + 1}, instrument: a, patterns: { p: { length: 0.25, groove: [${entries}] } } }`).join("\n")}
${song ?? `tracks: { ${voices.map((_, v) => `v${v + 1}: { play: "p*4" }`).join(", ")} }`}
`;
}

function run(text, count, write) {
  const sid = parseSidFile(compileSidSourceBytes(parseSidSource(text), { format: "sid" }).bytes);
  const mem = new Uint8Array(65536);
  mem.set(sid.payload, sid.loadAddress);
  const cpu = new Cpu6502(mem, { write });
  const call = (address) => {
    mem[0x01ff] = 0xff; mem[0x01fe] = 0xfe;
    Object.assign(cpu, { sp: 0xfd, pc: address, a: 0, x: 0, y: 0 });
    for (let i = 0; cpu.pc !== 0xffff; i++) {
      if (i > 1_000_000) throw new Error("the player does not return");
      cpu.step();
    }
  };
  call(sid.initAddress);
  return { mem, play: () => call(sid.playAddress), count };
}

/**
 * The registers after each of the first `count` calls, one list per register. `frequency`, `pulse`, `control` and `envelope`
 * belong to `voice` of the SID at `sid`; `cutoff`, `resonance`, `route`, `mode` and `volume` to the SID.
 */
export function play(text, count, voice = 1, sid = 0xd400) {
  const { mem, play: next } = run(text, count);
  const out = { frequency: [], pulse: [], control: [], envelope: [], cutoff: [], resonance: [], route: [], mode: [], volume: [] };
  for (let c = 0; c < count; c++) {
    next();
    const v = sid + (voice - 1) * 7;
    out.frequency.push(mem[v] | (mem[v + 1] << 8));
    out.pulse.push(mem[v + 2] | (mem[v + 3] << 8));
    out.control.push(mem[v + 4]);
    out.envelope.push((mem[v + 5] << 8) | mem[v + 6]);
    out.cutoff.push((mem[sid + 21] & 7) | (mem[sid + 22] << 3));
    out.resonance.push(mem[sid + 23] >> 4);
    out.route.push(mem[sid + 23] & 7);
    out.mode.push(mem[sid + 24] >> 4);
    out.volume.push(mem[sid + 24] & 15);
  }
  return out;
}

/** The SID registers (0 to 24) in the order in which each call writes them. */
export function writeOrder(text, count) {
  let order = [];
  const { play: next } = run(text, count, (address) => { if (address >= 0xd400 && address <= 0xd418) order.push(address - 0xd400); });
  return Array.from({ length: count }, () => { order = []; next(); return order; });
}

/** `n` times `value`. */
export const times = (n, value) => Array(n).fill(value);
/** `n` values from `first` with the same distance. */
export const ramp = (n, first, step) => Array.from({ length: n }, (_, i) => first + i * step);
