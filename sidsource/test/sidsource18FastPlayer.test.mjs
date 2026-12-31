import YAML from "yaml";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceToPrg, isSidSourceIrqHandler } from "../src/sidSourceCompiler.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { Cpu6502 } from "../src/sidSourceEmulator.js";

const score = (callRate, channels, stagger = false) => YAML.stringify({
  sidsource: "1.8", tempo: stagger ? 60 : 75, call_rate: callRate, player: { soft_start: false, ...(stagger ? { idle_writes: false, fast_irq: true } : {}) },
  sids: [{ id: "left", address: "$D400" }, { id: "right", address: "$D500" }],
  instruments: {
    sweep: { waveform: "pulse", pulse_width: 0.5, adsr: [0, 0, 12, 0],
      pulsetable: { steps: [{ add: 16, calls: 48 }, { add: -16, calls: 48 }], loop: 0 } },
  },
  voices: channels.map((id, i) => ({
    id, instrument: "sweep",
    patterns: { p: stagger ? { length: 1, groove: [
      { note: "-", len: (i + 1) / 8 }, { note: "C3", len: 64 - (i + 1) / 8 },
    ] } : { length: 4, groove: [i % 2 ? "E3" : "C3"] } },
  })),
  timeline: [{ section: "Pulse sweeps", bars: stagger ? 16 : 1, layers: Object.fromEntries(channels.map((id) => [`v${id}`, "p"])) }],
});

function player(callRate, channels, stagger = false) {
  const parsed = parseSidSource(score(callRate, channels, stagger));
  const compiled = compileSidSourceToPrg(parsed, { loop: !stagger });
  const { prg, initAddress, playAddress } = compiled;
  const memory = new Uint8Array(65536);
  memory.set(prg.subarray(2), prg[0] | prg[1] << 8);
  memory[1] = 0x37;
  const cpu = new Cpu6502(memory);
  cpu.call(initAddress);
  return { cpu, memory, playAddress, irqAddress: compiled.irqAddress };
}

test("a two-SID player accepts an explicit 800 Hz call rate at 1 MHz", () => {
  assert.doesNotThrow(() => player(800, [1, 4]));
  assert.throws(() => parseSidSource(score(801, [1, 4])), /800/);
});

test("six staggered pulse sweeps stay within the 1 MHz deadline for a minute at 400 Hz", () => {
  const { cpu, memory, playAddress, irqAddress } = player(400, [1, 2, 3, 4, 5, 6], true);
  assert.equal(memory[irqAddress + 4], 0x81);
  assert.ok(isSidSourceIrqHandler(memory.subarray(irqAddress, irqAddress + 6), memory.subarray(playAddress, playAddress + 3)));
  const addresses = [0xd402, 0xd409, 0xd410, 0xd502, 0xd509, 0xd510];
  const previous = addresses.map((address) => memory[address]);
  const changes = [0, 0, 0, 0, 0, 0];
  let worst = 0;
  for (let i = 0; i < 60 * 400; i += 1) {
    worst = Math.max(worst, cpu.call(playAddress));
    addresses.forEach((address, voice) => {
      const value = memory[address];
      if (value !== previous[voice]) changes[voice] += 1;
      previous[voice] = value;
    });
  }
  assert.ok(changes.every((count) => count > 23_000), JSON.stringify(changes));
  assert.ok(worst < (985_248 / 400) - 110, `worst call used ${worst} cycles before VIC and host IRQ overhead`);
});

test("a budget failure identifies the costly voices and their active tables", () => {
  assert.throws(() => player(800, [1, 2, 3, 4, 5, 6]), /use cpu: turbo.*largest voice estimates:.*SID 2 voice 1.*pulsetable/);
});

test("an alternating pulse width uses a single kept XOR mask and writes both widths every other call", () => {
  const raw = YAML.parse(score(400, [1, 4]));
  raw.instruments.sweep.pulsetable = { alternate: [820, 2137] };
  const compiled = compileSidSourceToPrg(parseSidSource(YAML.stringify(raw)));
  const memory = new Uint8Array(65536);
  memory.set(compiled.prg.subarray(2), compiled.loadAddress);
  memory[1] = 0x37;
  const cpu = new Cpu6502(memory);
  cpu.call(compiled.initAddress);
  const widths = [];
  for (let i = 0; i < 10; i++) {
    cpu.call(compiled.playAddress);
    widths.push((memory[0xd403] << 8) | memory[0xd402]);
  }
  assert.deepEqual(widths, [820, 2137, 820, 2137, 820, 2137, 820, 2137, 820, 2137]);
});

const vice = process.env.SIDSOURCE_TEST_VICE;
test("the 400 Hz pulse sweep services every timer deadline for 60 seconds on stock PAL", { skip: !vice, timeout: 120_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidsource-fast-irq-"));
  try {
    const compiled = compileSidSourceToPrg(parseSidSource(score(400, [1, 2, 3, 4, 5, 6], true)), { loop: false });
    const address = compiled.playTickAddress.toString(16).padStart(4, "0");
    const prg = path.join(dir, "sweep.prg");
    fs.writeFileSync(prg, compiled.prg);
    fs.writeFileSync(path.join(dir, "trace.mon"), `trace exec ${address}\nx\n`);
    const args = ["-default", "-pal", "-warp", "+sound", "-sidextra", "1", "-sid2address", "0xd500", "-moncommands", "trace.mon",
      "-monlog", "-monlogname", "ticks.log", "-limitcycles", "64000000", "-autostartprgmode", "1", "-autostart", prg];
    const result = process.platform === "linux" && !process.env.DISPLAY ? spawnSync("xvfb-run", ["-a", vice, ...args], { cwd: dir }) : spawnSync(vice, args, { cwd: dir });
    if (result.error) throw result.error;
    assert.match(result.stdout.toString() + result.stderr.toString(), /cycle limit reached/i);
    const log = fs.readFileSync(path.join(dir, "ticks.log"), "utf8");
    const cycles = [...log.matchAll(/Trace\s+exec [0-9a-f]+\)[^\r\n]*\r?\n[^\r\n]*?\s(\d+)\s*(?=\r?\n)/gi)].map((match) => Number(match[1]));
    assert.ok(cycles.length >= 24_001, `only ${cycles.length} calls were traced`);
    const period = Math.round(985_248 / 400);
    // IRQ entry and VIC bus stalls add bounded jitter. A lost or late timer deadline would shift the trace by a whole call.
    const slips = cycles.slice(0, 24_001).map((cycle, i) => cycle - cycles[0] - period * i);
    assert.ok(Math.max(...slips) - Math.min(...slips) <= 120);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a SID export refuses fast_irq, which only the PRG installer uses", () => {
  const doc = parseSidSource(score(400, [1], true));
  assert.throws(() => compileSidSourceBytes(doc, { format: "sid" }), /fast_irq.*export a PRG/);
  assert.doesNotThrow(() => compileSidSourceToPrg(doc));
});
