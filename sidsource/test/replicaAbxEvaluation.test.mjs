import test from "#test/runner";
import assert from "#test/assert";
import * as abx from "../src/replica/abx.js";
const { guessingProbability } = abx;
const evaluateAbxResults = (records) => {
  assert.equal(typeof abx.evaluateAbxResults, "function");
  return abx.evaluateAbxResults(records);
};

const saved = (listener, outcomes, pair = "pair-a") => ({ listener, pair, result: { trials: outcomes.length, right: outcomes.filter(Boolean).length,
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
  assert.deepEqual(report.perPair.map(({ pair, listeners, trials, right }) => ({ pair, listeners, trials, right })), [{ pair: "pair-a", listeners: 2, trials: 32, right: 16 }]);
});

test("ABX evaluation returns no probability without listener data", () => {
  assert.deepEqual(evaluateAbxResults([]), { listeners: 0, trials: 0, right: 0, probabilityByGuessing: null, perListener: [], perPair: [] });
});

test("ABX evaluation groups repeated listeners separately by pair", () => {
  const report = evaluateAbxResults([saved("p01", [true, true], "quiet"), saved("p01", [true, false], "dense")]);
  assert.equal(report.listeners, 1);
  assert.equal(report.trials, 4);
  assert.deepEqual(report.perPair.map(({ pair, listeners, trials, right }) => ({ pair, listeners, trials, right })), [
    { pair: "quiet", listeners: 1, trials: 2, right: 2 }, { pair: "dense", listeners: 1, trials: 2, right: 1 },
  ]);
});

test("ABX evaluation rejects duplicate listeners and inconsistent saved files", () => {
  assert.throws(() => evaluateAbxResults([saved("p01", [true]), saved("p01", [false])]), /unique/);
  assert.throws(() => evaluateAbxResults([{ listener: "p01", pair: "pair-a", result: { trials: 2, right: 1, answers: [{ excerpt: "x", right: true }] } }]), /invalid/);
  assert.throws(() => evaluateAbxResults([{ listener: "p01", pair: "pair-a", result: { trials: 1, right: 0, answers: [{ excerpt: "x", right: true }] } }]), /does not match/);
});


test("a large pooled study at chance does not underflow to zero", () => {
  const result = evaluateAbxResults(Array.from({ length: 200 }, (_, i) => saved(`p${i}`, [...Array(8).fill(true), ...Array(8).fill(false)])));
  assert.equal(result.trials, 3200);
  assert.ok(result.probabilityByGuessing > 0.5 && result.probabilityByGuessing < 0.51);
  assert.equal(guessingProbability(0, 3200), 1);
});

test("excerpts in which the two sounds are all but equal are not used", () => {
  const rate = 100, seconds = 20;
  const a = new Int16Array(rate * seconds), b = new Int16Array(rate * seconds);
  // Differences of 1000 from 0 to 4 s, of 200 from 8 to 12 s and of 5 from 14 to 18 s.
  b.fill(1000, 0, 4 * rate);
  b.fill(200, 8 * rate, 12 * rate);
  b.fill(5, 14 * rate, 18 * rate);
  assert.deepEqual(abx.chooseExcerpts(a, b, rate, [14, 0, 8, 1]), [0, 8]);
  // Without preferred times: the largest difference first, and no two that overlap by more than half.
  assert.deepEqual(abx.chooseExcerpts(a, b, rate, []).slice(0, 2), [0, 2]);
  assert.ok(!abx.chooseExcerpts(a, b, rate, []).includes(14));
});
