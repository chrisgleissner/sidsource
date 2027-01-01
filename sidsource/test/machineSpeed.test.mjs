import test from "#test/runner";
import assert from "#test/assert";
import { factorFor, machineFactor } from "./helpers/machineSpeed.mjs";

test("the machine factor stays between one and two", () => {
  const factor = machineFactor();
  assert.ok(factor >= 1 && factor <= 2, `machine factor ${factor}`);
});

test("factorFor never tightens the limit and caps it at two", () => {
  assert.equal(factorFor(50, 100), 1);
  assert.equal(factorFor(150, 100), 1.5);
  assert.equal(factorFor(1_000, 100), 2);
});
