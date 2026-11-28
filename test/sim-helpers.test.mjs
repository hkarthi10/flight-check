import { test } from "node:test";
import assert from "node:assert/strict";
import { authFailureMessage, initFailureMessage, makeRng, parseRateMap, rateForArm, unmatchedRateKeys } from "../sim/sim-helpers.mjs";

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

test("error rates match arms case-insensitively", () => {
  const errors = parseRateMap("VARIANT_b=0.40,control=0.01");
  assert.equal(rateForArm(errors, "variant_b"), 0.4);
  assert.equal(rateForArm(errors, "CONTROL"), 0.01);
  assert.equal(rateForArm(errors, "missing"), undefined);
});

test("unmatched --errors keys are reported", () => {
  const errors = parseRateMap("VARIANT_B=0.4,typo=0.5");
  assert.deepEqual(unmatchedRateKeys(errors, ["variant_b"]), ["typo"]);
  assert.deepEqual(unmatchedRateKeys(errors, ["VARIANT_B", "typo"]), []);
});

test("init failure names the local API, Docker check and error message", () => {
  const msg = initFailureMessage("http://localhost:8000/api/v1/", new Error("fetch failed"));
  assert.equal(msg, "Cannot reach Flagsmith at http://localhost:8000/api/v1/. Is Docker running? (docker ps) fetch failed");
});

test("unauthorised status points at the environment key", () => {
  assert.equal(authFailureMessage(401), "HTTP 401: check the environment key.");
  assert.equal(authFailureMessage(403), "HTTP 403: check the environment key.");
});

test("seeded RNG produces the same sequence", () => {
  const first = makeRng(42);
  const second = makeRng(42);
  const other = makeRng(43);
  const sequence = [first(), first(), first()];
  assert.deepEqual([second(), second(), second()], sequence);
  assert.notDeepEqual([other(), other(), other()], sequence);
});
