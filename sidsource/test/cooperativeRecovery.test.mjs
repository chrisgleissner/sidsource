import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";
import test from "#test/runner";
import assert from "#test/assert";
import { buildFixture } from "./helpers/reconstructFixtures.mjs";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";
import { reconstructSid } from "../src/reconstruct/reconstruct.js";
import { judgeReplica } from "../src/replica/replica.js";

const seconds = 30;
const bytes = new Uint8Array(buildFixture("hardRestart").sid);
const tune = { bytes };

test("long replica comparisons and audible recoveries leave time for other requests", { timeout: 60_000 }, async () => {
  const engine = sharedEngine();
  const timer = monitorEventLoopDelay({ resolution: 5 });
  timer.enable();
  try {
    await wait(20);
    const comparison = await judgeReplica(tune, tune, { engine, audioEngine: engine, seconds });
    await wait(20);
    assert.equal(comparison.report.verdict, "identical");
    assert.ok(timer.max < 250_000_000, `comparison stalled timers for ${Math.round(timer.max / 1e6)} ms`);

    timer.reset();
    const recovery = await reconstructSid(bytes, { engine, seconds, audible: true });
    await wait(20);
    assert.equal(recovery.report.compile.ok, true);
    assert.ok(timer.max < 250_000_000, `recovery stalled timers for ${Math.round(timer.max / 1e6)} ms`);
  } finally {
    timer.disable();
  }
});

test("cancellation during comparison and recovery reaches the caller", { timeout: 60_000 }, async () => {
  const engine = sharedEngine();
  const trace = await engine.trace({ sid: bytes, seconds });
  for (const run of [
    (options) => judgeReplica(tune, tune, { ...options, audioEngine: options.engine, registersOnly: true }),
    (options) => reconstructSid(bytes, { ...options, audible: true }),
  ]) {
    const controller = new AbortController();
    const reason = new Error("cancel recovery");
    let timer;
    const stub = {
      async trace(request) {
        assert.equal(request.signal, controller.signal);
        timer ??= setTimeout(() => controller.abort(reason), 20);
        return trace;
      },
    };
    try {
      await assert.rejects(run({ engine: stub, seconds, signal: controller.signal }), (error) => error === reason);
    } finally {
      clearTimeout(timer);
    }
  }
});
