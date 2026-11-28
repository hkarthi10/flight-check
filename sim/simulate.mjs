// Traffic simulator using the REAL Flagsmith JS client (>= 12.4.0).
// Usage:
//   node sim/simulate.mjs --env-key <CLIENT_SIDE_KEY> --flag checkout_button --users 300
// Optional: --api http://localhost:8000/api/v1/  --events-url http://localhost:8000/api/
//           --event purchase  --rates control=0.10,variant_b=0.16
//           --errors variant_b=0.40  --seed 42  --verbose  --json demo-tally.json
//           --dry-run (local tally only: no events are sent)
import { createFlagsmithInstance } from "@flagsmith/flagsmith/isomorphic";
import { authFailureMessage, buildTallyPayload, initFailureMessage, makeRng, parseRateMap, rateForArm, unmatchedRateKeys, writeTallyJson } from "./sim-helpers.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : "true"]);
    return acc;
  }, []),
);

const envKey = args["env-key"] ?? process.env.FLAGSMITH_ENV_KEY;
const flagName = args.flag;
if (!envKey || !flagName) {
  const missing = [!envKey && "--env-key", !flagName && "--flag"].filter(Boolean).join(" and ");
  console.error(`Cannot start simulator: ${missing} missing. Pass a client-side key and flag name, e.g. --env-key KEY --flag checkout_button.`);
  process.exit(2);
}
const api = args.api ?? "http://localhost:8000/api/v1/";
const eventsApiUrl = args["events-url"] ?? "http://localhost:8000/api/";
const users = Number(args.users ?? 200);
const eventName = args.event ?? "purchase";
const verbose = args.verbose === "true";
const dryRun = args["dry-run"] === "true";
const rates = parseRateMap(args.rates);
const errorRates = parseRateMap(args.errors);
const baseRate = 0.1;
const rng = makeRng(args.seed === undefined ? undefined : Number(args.seed));
if (dryRun) console.log("DRY RUN: no events were sent");
if (args.seed !== undefined) console.log(`Seed: ${args.seed}`);
const runId = Date.now().toString(36);

const tally = {};
let notEnrolled = 0;
let canClose = true;
for (let i = 1; i <= users; i++) {
  const fs = createFlagsmithInstance();
  let firstStatus;
  const fetchWithStatus = async (...args) => {
    const res = await fetch(...args);
    if (firstStatus === undefined) firstStatus = res.status;
    return res;
  };
  const authFailed = () => firstStatus === 401 || firstStatus === 403;
  try {
    await fs.init({
      environmentID: envKey,
      api,
      enableEvents: !dryRun,
      ...(dryRun ? {} : { eventProcessorConfig: { eventsApiUrl } }),
      identity: `sim_${runId}_${i}`,
      enableLogs: verbose,
      fetch: fetchWithStatus,
    });
  } catch (e) {
    console.error(initFailureMessage(api, e));
    if (authFailed()) console.error(authFailureMessage(firstStatus));
    process.exit(1);
  }
  if (authFailed()) console.error(authFailureMessage(firstStatus));
  const flag = fs.getExperimentFlag(flagName);
  if (i === 1) console.log("First flag object seen:", JSON.stringify(flag));
  if (!flag?.experiment?.inExperiment) {
    notEnrolled++;
    continue; // no exposure was recorded by the SDK
  }
  const arm = String(flag.variant ?? flag.value ?? "unknown");
  tally[arm] ??= { exposures: 0, conversions: 0, errors: 0 };
  tally[arm].exposures++;
  if (rng() < (rateForArm(rates, arm) ?? baseRate)) {
    if (!dryRun) fs.trackEvent(eventName, { value: 1, metadata: { source: "flight-check-sim" } });
    tally[arm].conversions++;
  }
  if (rng() < (rateForArm(errorRates, arm) ?? 0)) {
    if (!dryRun) fs.trackEvent("checkout_error", { value: 1, metadata: { source: "flight-check-sim" } });
    tally[arm].errors++;
  }
  if (!dryRun) await fs.flushEvents();
  if (typeof fs.close === "function") await fs.close(1000);
  else canClose = false;
}
console.log("\nSimulated:", JSON.stringify(tally, null, 2));
const armsSeen = Object.keys(tally);
console.log(`Arms seen: ${armsSeen.length ? armsSeen.join(", ") : "(none)"}`);
const unmatched = unmatchedRateKeys(rates, armsSeen);
if (unmatched.length)
  console.error(
    `\nWARNING: --rates keys matched no arm: ${unmatched.join(", ")} (active arms: ${armsSeen.join(", ") || "(none)"}). Fix the arm names or remove those keys, then rerun.`,
  );
const unmatchedErrors = unmatchedRateKeys(errorRates, armsSeen);
if (unmatchedErrors.length)
  console.error(
    `\nWARNING: --errors keys matched no arm: ${unmatchedErrors.join(", ")} (active arms: ${armsSeen.join(", ") || "(none)"}). Fix the arm names or remove those keys, then rerun.`,
  );
if (notEnrolled) console.log(`Users not enrolled in a running experiment (no exposure recorded): ${notEnrolled}`);
if (args.json) {
  await writeTallyJson(args.json, buildTallyPayload(flagName, eventName, tally));
  console.log(`Wrote tally JSON to ${args.json}`);
}
if (!canClose) await new Promise((resolve) => setTimeout(resolve, 250));
if (dryRun) console.log("DRY RUN: no events were sent");
