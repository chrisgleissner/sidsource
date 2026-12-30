import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAbxResults, guessingProbability } from "../src/replica/abx.ts";

const saved = (listener, outcomes) => ({ listener, result: { trials: outcomes.length, right: outcomes.filter(Boolean).length,
  answers: outcomes.map((right, i) => ({ excerpt: `excerpt-${i % 2}`, right })) } });

test("ABX chance probability is the exact one-sided binomial tail", () => {
  assert.equal(guessingProbability(16, 16), 1 / 65536);
  assert.equal(guessingProbability(8, 16), 0.5981903076171875);
  assert.equal(guessingProbability(0, 16), 1);
});

test("ABX evaluation combines listener trials and retains per-listener chance", () => {
  const report = evaluateAbxResults([saved("p01", Array(16).fill(true)), saved("p02", Array(16).fill(false))]);
  assert.deepEqual([report.listeners, report.trials, report.right], [2, 32, 16]);
  assert.equal(report.probabilityByGuessing, guessingProbability(16, 32));
  assert.equal(report.perListener[0].probabilityByGuessing, 1 / 65536);
  assert.equal(report.perListener[1].probabilityByGuessing, 1);
});

test("ABX evaluation returns no probability without listener data", () => {
  assert.deepEqual(evaluateAbxResults([]), { listeners: 0, trials: 0, right: 0, probabilityByGuessing: null, perListener: [] });
});

test("ABX evaluation rejects duplicate listeners and inconsistent saved files", () => {
  assert.throws(() => evaluateAbxResults([saved("p01", [true]), saved("p01", [false])]), /unique/);
  assert.throws(() => evaluateAbxResults([{ listener: "p01", result: { trials: 2, right: 1, answers: [{ excerpt: "x", right: true }] } }]), /invalid/);
  assert.throws(() => evaluateAbxResults([{ listener: "p01", result: { trials: 1, right: 0, answers: [{ excerpt: "x", right: true }] } }]), /does not match/);
});
