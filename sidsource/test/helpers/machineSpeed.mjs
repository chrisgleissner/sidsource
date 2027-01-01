// How much slower this machine is than the one on which the CPU limits of the tests were meant to hold. Shared CI machines
// differ by a factor of almost two for the same work, so a test with a fixed limit fails there by chance. The workload
// uses no code of this repository: a slower compiler or converter does not get more time.
//
// The references are 1.5 times the median on the machine where the workload was written (an idle desktop).
const NODE_REFERENCE_MS = 215.76; // 1.5 x 143.84 ms
const BUN_REFERENCE_MS = 306.45; // 1.5 x 204.30 ms

export function factorFor(measured, reference) {
  return Math.min(2, Math.max(1, measured / reference));
}

function workload() {
  const values = new Uint32Array(25_000);
  const counts = new Map();
  const totals = {};
  let text = "";
  for (let i = 0; i < values.length; i++) {
    values[i] = (i * 17 + 3) >>> 0;
    const key = `k${i % 2_500}`;
    counts.set(key, (counts.get(key) ?? 0) + values[i]);
    totals[key] = (totals[key] ?? 0) + i;
    if (i % 25 === 0) text += `${key}:${values[i]}|`;
  }
  let sum = 0;
  for (const value of values) sum = (sum + value) >>> 0;
  return sum + counts.size + Object.keys(totals).length + text.length;
}

function runWorkload() {
  let result = 0;
  for (let i = 0; i < 16; i++) result ^= workload();
  return result;
}

export function machineFactor() {
  runWorkload();
  const samples = Array.from({ length: 5 }, () => {
    const started = process.cpuUsage();
    runWorkload();
    const usage = process.cpuUsage(started);
    return (usage.user + usage.system) / 1_000;
  }).sort((a, b) => a - b);
  const measured = samples[2];
  const reference = process.versions.bun ? BUN_REFERENCE_MS : NODE_REFERENCE_MS;
  const factor = factorFor(measured, reference);
  console.log(`# machine speed: workload ${measured.toFixed(1)} ms, reference ${reference} ms, factor ${factor.toFixed(2)}`);
  return factor;
}
