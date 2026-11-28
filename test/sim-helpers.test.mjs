import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authFailureMessage, buildTallyPayload, initFailureMessage, makeRng, parseRateMap, rateForArm, unmatchedRateKeys, writeTallyJson } from "../sim/sim-helpers.mjs";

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
  assert.equal(msg, "Cannot reach Flagsmith at http://localhost:8000/api/v1/ (fetch failed). Check `docker ps`, start Flagsmith, then rerun.");
});

test("unauthorised status points at the environment key", () => {
  assert.equal(authFailureMessage(401), "HTTP 401: the environment key was rejected. Check FLAGSMITH_ENV_KEY (client-side key), then rerun with --env-key.");
  assert.equal(authFailureMessage(403), "HTTP 403: the environment key was rejected. Check FLAGSMITH_ENV_KEY (client-side key), then rerun with --env-key.");
});

test("tally JSON contains flag, event, arms and generatedAt", async () => {
  const arms = { control: { exposures: 2, conversions: 1, errors: 0 } };
  const payload = buildTallyPayload("checkout_button", "purchase", arms, "2026-11-28T00:00:00.000Z");
  assert.deepEqual(payload, {
    flag: "checkout_button",
    event: "purchase",
    arms,
    generatedAt: "2026-11-28T00:00:00.000Z",
  });
  assert.ok(!Number.isNaN(Date.parse(buildTallyPayload("f", "e", {}).generatedAt)));

  const dir = await mkdtemp(join(tmpdir(), "flight-check-"));
  try {
    const file = join(dir, "tally.json");
    await writeTallyJson(file, payload);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), payload);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("seeded RNG produces the same sequence", () => {
  const first = makeRng(42);
  const second = makeRng(42);
  const other = makeRng(43);
  const sequence = [first(), first(), first()];
  assert.deepEqual([second(), second(), second()], sequence);
  assert.notDeepEqual([other(), other(), other()], sequence);
});
