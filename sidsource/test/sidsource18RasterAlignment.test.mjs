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

const ROWS = "C4 D4 E4 F4";
/** `sids` SIDs of three voices; voice n plays `instruments[n % instruments.length]`. */
const layered = (line, instruments, { sids = 1, player = {}, groove = ROWS } = {}) => parseSidSource(JSON.stringify({
  sidsource: "1.8", title: "Last write", tempo: 125, player: { steady_writes: true, soft_start: false, raster_line: line, ...player },
  ...(sids > 1 ? { sids: ["$D400", "$D420", "$D440"].slice(0, sids).map((address, i) => ({ id: `s${i}`, address })) } : {}),
  instruments: Object.fromEntries(instruments.map((extra, i) => [`i${i}`, { waveform: "pulse", adsr: [0, 5, 10, 2], ...extra }])),
  voices: Array.from({ length: 3 * sids }, (_, v) => ({ id: v + 1, instrument: `i${v % instruments.length}`, patterns: { p: { length: 1, groove } } })),
  timeline: [{ bars: 1, layers: Object.fromEntries(Array.from({ length: 3 * sids }, (_, v) => [`v${v + 1}`, "p"])) }],
}));
const limit = (line) => (48 - line + 312) % 312 * 63;
const restart = (hard_restart) => ({ hard_restart });
/** The time that the error reports for the last write, or undefined for an accepted score. */
const rejected = (doc, pattern, options = {}) => {
  let message = "";
  assert.throws(() => compileSidSourceToPrg(doc, options), (error) => {
    message = error.message;
    return error.path === "$.player.raster_line" && pattern.test(message);
  });
  return Number(/last one comes (\d+) cycles/.exec(message)[1]);
};

test("regate gaps that add up under a descending or mixed write_order count against the raster line", () => {
  const descending = { player: { write_order: ["filter", 3, 2, 1] } };
  const mixed = { sids: 3, player: { write_order: [3, 6, 9, 2, 5, 8, 1, 4, 7, "filter"], write_gap: 200 } };
  // The last writes were measured with a separate harness, and on screen in VICE.
  for (const [line, regate, options, last] of [[251, 2500, descending, 7283], [0, 1500, descending, 4556], [251, 900, mixed, 9754]]) {
    const doc = layered(line, [restart({ frames: 0, regate })], options);
    const cycles = rejected(doc, /hard_restart\.regate costs the most.*write_order lists in ascending order/);
    assert.ok(Math.abs(cycles - last) <= 20, `${cycles} instead of ${last}`);
  }
  // In ascending order the gaps of one SID pass together.
  assert.doesNotThrow(() => compileSidSourceBytes(layered(251, [restart({ frames: 0, regate: 2500 })])));
});

test("late attacks and releases and several SIDs count against the raster line, and the error names the field", () => {
  rejected(layered(35, [restart({ late_start: true })]), /hard_restart\.late_start costs the most.*raster_line: 251/);
  rejected(layered(35, [{ adsr: [0, 5, 10, 7], release_start: "late" }]), /release_start: late costs the most/);
  // Three SIDs with late attacks write for about 2490 cycles: line 8 leaves 2520 and line 10 leaves 2394.
  const late = [restart({ late_start: true })];
  assert.doesNotThrow(() => compileSidSourceBytes(layered(8, late, { sids: 3 })));
  rejected(layered(10, late, { sids: 3 }), /late_start/);
  rejected(layered(35, [{}], { sids: 3, player: { write_gap: 300 } }), /write_gap costs the most/);
});

test("the call that ends a song which plays once counts against the raster line", () => {
  // The writes of three SIDs end after about 680 cycles of line 35, which leaves 819. The last call of a song that plays
  // once calculates first and then silences the SIDs, about 1200 cycles.
  const doc = layered(35, [{}], { sids: 3 });
  assert.doesNotThrow(() => compileSidSourceToPrg(doc));
  rejected(doc, /ends a song which plays once/, { loop: false });
});

test("voices that loop on their own periods are calculated with their waits one after the other", () => {
  const doc = (line, player = {}) => parseSidSource(JSON.stringify({
    sidsource: "1.8", title: "Own loops", tempo: 125, player: { steady_writes: true, soft_start: false, raster_line: line, ...player },
    instruments: { a: { waveform: "pulse", adsr: [0, 5, 10, 2], hard_restart: { frames: 0, regate: 2400 } } },
    voices: [1, 2, 3].map((id) => ({ id, instrument: "a", patterns: { p: { groove: "C4 D4 E4 F4" } } })),
    tracks: { v1: { play: "p" }, v2: { play: "p*2" }, v3: { play: "p*3" } },
  }));
  // Three gaps of 2400 cycles can meet: more than the 6867 cycles that line 251 leaves.
  rejected(doc(251), /hard_restart\.regate/);
  // A score with tracks also gets the write fields of the player.
  const bytes = (player) => Buffer.from(compileSidSourceBytes(doc(undefined, player)).bytes).toString("base64");
  for (const player of [{ write_gap: 300 }, { write_order: ["filter", 3, 2, 1] }, { gate_last: true }]) assert.notEqual(bytes(player), bytes({}), JSON.stringify(player));
});

test("no accepted score writes the SID after the border", () => {
  // Deterministic, so a failure can be repeated.
  let seed = 4;
  const random = (n) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
  const restarts = [{}, restart({ frames: 0, regate: true }), restart({ frames: 0, regate: 700 }), restart({ frames: 0, regate: 2400 }),
    restart({ late_start: true }), { adsr: [8, 5, 10, 2], ...restart({ frames: 2, start_level: 90 }) }, { adsr: [0, 5, 10, 7], release_start: "late" }];
  let accepted = 0, refused = 0;
  for (let n = 0; n < 40; n += 1) {
    const sids = 1 + random(3);
    const player = [{}, { write_order: ["filter", 3, 2, 1] }, { write_order: [2, 3, 1, "filter"] }, { write_gap: 80 + random(300) }][random(4)];
    const line = random(2) ? 251 + random(51) : random(36);
    const loop = random(3) > 0;
    const doc = layered(line, [restarts[random(restarts.length)], restarts[random(restarts.length)]], { sids, player });
    let compiled;
    try {
      compiled = compileSidSourceToPrg(doc, { loop });
    } catch (error) {
      assert.ok(["$.player.raster_line", "$.cpu"].includes(error.path), error.message);
      refused += 1;
      continue;
    }
    accepted += 1;
    const memory = new Uint8Array(0x10000);
    memory.set(compiled.prg.subarray(2), compiled.loadAddress);
    memory[1] = 0x37;
    memory[0xd019] = 1;
    let start = 0, last = 0;
    const cpu = new Cpu6502(memory, { write: (address) => { if (address >= 0xd400 && address < 0xd460) last = cpu.cycles - start; } });
    cpu.call(compiled.initAddress);
    memory[0x0314] = compiled.irqAddress & 0xff;
    memory[0x0315] = compiled.irqAddress >> 8;
    for (let call = 0; call < 2 * compiled.totalFrames + 4; call += 1) {
      start = cpu.cycles;
      cpu.sp = 0xfd;
      cpu.pc = compiled.irqAddress;
      while (cpu.pc !== 0xea31) cpu.step();
      // Interrupt entry: the interrupted instruction, the interrupt and the KERNAL, 43 cycles.
      assert.ok(43 + last <= limit(line), `${JSON.stringify({ n, sids, player, line, loop })}: call ${call} writes ${43 + last} cycles after line ${line}`);
      if (memory[0x0315] !== compiled.irqAddress >> 8) break;
    }
  }
  assert.ok(accepted >= 10 && refused >= 5, `${accepted} accepted, ${refused} refused`);
});
