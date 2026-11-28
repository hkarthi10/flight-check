import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRateMap, rateForArm, unmatchedRateKeys } from "../sim/sim-helpers.mjs";

test("rates match arm names case-insensitively", () => {
  const rates = parseRateMap("control=0.10,VARIANT_B=0.16");
  assert.equal(rateForArm(rates, "variant_b"), 0.16);
  assert.equal(rateForArm(rates, "Control"), 0.1);
  assert.equal(rateForArm(rates, "other"), undefined);
});

test("unmatched --rates keys are reported", () => {
  const rates = parseRateMap("control=0.10,variant_b=0.16,typo=0.5");
  assert.deepEqual(unmatchedRateKeys(rates, ["Control", "VARIANT_B"]), ["typo"]);
  assert.deepEqual(unmatchedRateKeys(rates, ["control", "variant_b", "typo"]), []);
  assert.deepEqual(unmatchedRateKeys(parseRateMap("control=0.1"), []), ["control"]);
});
