// The share of item-calls in which two files agree when the players of their editors run them: how far a conversion is
// from `musical`, which names the first difference only.
import { captureExecution, callWrites } from "../../src/verify/native/execution.ts";
import { FORMATS } from "./formats.mjs";

async function run(format, bytes, subtune, calls) {
  const loaded = await FORMATS[format].load(bytes);
  const side = loaded.subtunes?.[subtune];
  if (!side) return undefined;
  return side.image ? captureExecution(side.image, { maxCalls: calls }) : side.execution;
}

/** The 25 registers of each SID after each call; calls past a detected loop repeat it. */
function states(execution, calls, sids) {
  const state = new Uint8Array(32 * sids), out = [];
  for (let call = 0; call <= calls; call++) {
    const at = call <= execution.calls ? call : execution.loop ? execution.loop.start + ((call - execution.loop.start) % execution.loop.period) : -1;
    if (at < 0) break;
    const { from, to } = callWrites(execution, at);
    for (let i = from; i < to; i++) if (execution.sid[i] < sids) state[execution.sid[i] * 32 + execution.register[i]] = execution.value[i];
    out.push(state.slice());
  }
  return out;
}

const near = (a, b) => Math.abs(a - b) <= 2 || (a > 0 && b > 0 && Math.abs(1200 * Math.log2(b / a)) <= 5);

/** Over the first subtune, up to the compared horizon of the report, with its alignment. */
export async function registerShare(sourceBytes, source, outputBytes, target, report, limit = 4000) {
  const summary = report.subtunes[0];
  const alignment = summary?.alignment ?? 0;
  const horizon = Math.min(limit, summary?.horizon?.calls ?? summary?.calls ?? 1500);
  const sids = 1;
  const a = await run(source, sourceBytes, 0, horizon + 64), b = await run(target, outputBytes, 0, horizon + 64);
  if (!a || !b) return 0;
  const x = states(a, horizon + 64, sids), y = states(b, horizon + 64, sids);
  let agree = 0, total = 0;
  const item = (ok) => { total++; if (ok) agree++; };
  for (let call = Math.max(1, 1 - alignment); call <= horizon; call++) {
    const p = x[call], q = y[call + alignment];
    if (!p || !q) { if (!p) break; total += 18; continue; }
    for (let v = 0; v < 3; v++) {
      const r = v * 7;
      item(p[r + 4] === q[r + 4]);
      item(p[r + 5] === q[r + 5]);
      item(p[r + 6] === q[r + 6]);
      const sounds = (p[r + 4] & 0xf0) !== 0;
      item(!sounds || near(p[r] | (p[r + 1] << 8), q[r] | (q[r + 1] << 8)));
      item(!(p[r + 4] & 0x40) || Math.abs((p[r + 2] | ((p[r + 3] & 15) << 8)) - (q[r + 2] | ((q[r + 3] & 15) << 8))) <= 16);
    }
    const routed = ((p[23] | q[23]) & 7) !== 0;
    item(!routed || Math.abs(((p[21] & 7) | (p[22] << 3)) - ((q[21] & 7) | (q[22] << 3))) <= 16);
    item(p[23] === q[23] || !routed);
    item(p[24] === q[24]);
  }
  return total ? agree / total : 0;
}
