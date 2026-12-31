import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { compileSidSourceToPrg } from "../src/sidSourceCompiler.js";
import { Cpu6502 } from "../src/sidSourceEmulator.js";

const score = (line, options = {}) => parseSidSource(JSON.stringify({
  sidsource: "1.8", title: "Layered noise", tempo: 125,
  player: { steady_writes: true, soft_start: false, raster_line: line, ...options },
  sids: [{ id: "a", address: "$D400" }, { id: "b", address: "$D420" }],
  instruments: { n: { waveform: "noise", adsr: [0, 5, 0, 0], hard_restart: { frames: 0 } } },
  voices: [1, 4].map((id) => ({ id, instrument: "n", patterns: { a: { length: 1, groove: "C4 - C4 - " } } })),
  timeline: [{ bars: 1, layers: { v1: "a", v4: "a" } }],
}));

test("raster alignment requires steady writes, a safe PAL line, and a standalone PRG", () => {
  assert.doesNotThrow(() => score(0));
  assert.equal(score(0).player.rasterLine, 0);
  assert.throws(() => score(51), /border line/);
  assert.throws(() => score(260, { steady_writes: false }), /steady_writes/);
  assert.throws(() => compileSidSourceBytes(score(35, { write_gap: 600 })), /fit before the next badline/);
  assert.throws(() => compileSidSourceBytes(score(260), { format: "sid" }), /PRG installer/);
  assert.ok(compileSidSourceBytes(score(260), { format: "prg" }).bytes.length > 1000);
});

test("a play-once raster player disables its VIC IRQ before returning to KERNAL", () => {
  const compiled = compileSidSourceToPrg(score(260), { loop: false });
  const memory = new Uint8Array(0x10000);
  memory.set(compiled.prg.subarray(2), compiled.loadAddress);
  memory[1] = 0x37;
  const cpu = new Cpu6502(memory);
  cpu.call(compiled.initAddress);
  memory[0x0314] = compiled.irqAddress & 0xff;
  memory[0x0315] = compiled.irqAddress >> 8;
  memory[0xd01a] = 1;
  memory[0xdc0d] = 1;
  for (let call = 0; call <= compiled.totalFrames; call += 1) cpu.call(compiled.playAddress);
  assert.deepEqual([...memory.slice(0x0314, 0x0316)], [0x31, 0xea], "finish_song restored the KERNAL vector");
  assert.equal(memory[0xd019] & 1, 1, "finish_song acknowledged the pending raster IRQ");
  assert.equal(memory[0xd01a] & 1, 0, "finish_song disabled the VIC raster IRQ");
  assert.equal(memory[0xdc0d], 0x81, "finish_song re-enabled the KERNAL CIA1 Timer A IRQ");
});

const vice = process.env.SIDSOURCE_TEST_VICE;
test("PAL text screen keeps layered SID writes within 8 cycles for a full minute", { skip: !vice, timeout: 120_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidsource-raster-"));
  try {
    fs.writeFileSync(path.join(dir, "trace.mon"), "trace store d404\ntrace store d424\nx\n");
    const read = (line, name) => {
      fs.writeFileSync(path.join(dir, `${name}.prg`), compileSidSourceBytes(score(line)).bytes);
      const args = ["-default", "-pal", "-warp", "+sound", "-sidextra", "1", "-sid2address", "0xd420", "-moncommands", "trace.mon",
        "-monlog", "-monlogname", `${name}.log`, "-limitcycles", "65000000", "-autostartprgmode", "1", "-autostart", path.join(dir, `${name}.prg`)];
      const result = process.platform === "linux" && !process.env.DISPLAY ? spawnSync("xvfb-run", ["-a", vice, ...args], { cwd: dir }) : spawnSync(vice, args, { cwd: dir });
      if (result.error) throw result.error;
      assert.match(result.stdout.toString() + result.stderr.toString(), /cycle limit reached/i);
      const log = fs.readFileSync(path.join(dir, `${name}.log`), "utf8");
      const writes = [...log.matchAll(/Trace store (d404|d424)\)\s+(\d+)[^\r\n]*\r?\n[^\r\n]*?\s(\d+)\s*(?=\r?\n)/g)].slice(2);
      const gaps = [];
      let inBorderWindow = 0;
      for (let i = 0; i + 1 < writes.length; i += 2) {
        assert.equal(writes[i][1], "d404");
        assert.equal(writes[i + 1][1], "d424");
        const line = Number(writes[i][2]);
        if (line >= 260 && line <= 269) inBorderWindow++;
        gaps.push(Number(writes[i + 1][3]) - Number(writes[i][3]));
      }
      assert.ok(gaps.length >= 60 * 985248 / 19656, `only ${gaps.length} calls recorded: ${log.slice(0, 1300)}`);
      return { jitter: Math.max(...gaps) - Math.min(...gaps), inBorderWindow, calls: gaps.length };
    };
    const aligned = read(260, "aligned");
    assert.ok(aligned.jitter <= 8, `SID spacing varied by ${aligned.jitter} cycles`);
    assert.equal(aligned.inBorderWindow, aligned.calls);
    const control = read(undefined, "unaligned");
    // CIA timing can land in a quiet part of the frame by chance. It does not lock to the requested raster line.
    assert.ok(control.inBorderWindow < control.calls);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const waiting = (line, restart, adsr = [0, 5, 10, 2]) => parseSidSource(JSON.stringify({
  sidsource: "1.8", title: "Waits in the writes", tempo: 125, player: { steady_writes: true, soft_start: false, raster_line: line },
  instruments: { a: { waveform: "pulse", adsr, hard_restart: restart } },
  voices: [1, 2, 3].map((id) => ({ id, instrument: "a", patterns: { p: { length: 1, groove: "C4 D4 E4 F4" } } })),
  timeline: [{ bars: 1, layers: { v1: "p", v2: "p", v3: "p" } }],
}));

test("the waits of regate, start_level and late attacks count against the raster line", () => {
  // Line 35 leaves (48 - 35) * 63 = 819 cycles, line 251 leaves 109 * 63 = 6867. A gap of 2500 cycles alone, and three
  // start levels of 200 at 9 cycles a level (5400), are longer than 819.
  for (const [restart, adsr] of [[{ frames: 0, regate: 2500 }], [{ frames: 2, start_level: 200 }, [8, 5, 10, 2]]]) {
    assert.throws(() => compileSidSourceBytes(waiting(35, restart, adsr)), /fit before the next badline/);
    assert.doesNotThrow(() => compileSidSourceBytes(waiting(251, restart, adsr)));
  }
  // Three gate switches without a gap still fit: the writes of one SID take 271 cycles.
  assert.doesNotThrow(() => compileSidSourceBytes(waiting(35, { frames: 0, regate: true })));
});
