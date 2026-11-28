#!/usr/bin/env node
import { plan } from "./plan.js";
import { checkBatchSize, checkEventsUrl, checkTimestamp, MANUAL_CHECKLIST, type CheckResult } from "./checks.js";
import { evaluateGuardrail } from "./guard.js";
import { sendProbeEvent } from "./roundtrip.js";
import { buildHealthPayload, postHealth } from "./health.js";

function flags(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true";
  }
  return out;
}

const icon = { ok: "PASS", warn: "WARN", fail: "FAIL" } as const;
const show = (r: CheckResult) => console.log(`[${icon[r.severity]}] ${r.name}: ${r.message}`);

function usage() {
  console.log(`flight-check <command>

  doctor --api-url <url> [--events-url <url>] [--env-key <client-side key>]
      Check a self-hosted Flagsmith Experimentation setup.
  plan --baseline 0.05 --lift 0.2 --daily 400 [--arms 2]
      Estimate sample size and days to a decision.
  guard --exposures 500 --bad 40 [--max-rate 0.05] [--min 100] [--arm variant_b]
        [--feature checkout_button --webhook-url <Feature Health webhook> [--environment Development]]
      Evaluate a guardrail; with --webhook-url, report healthy/unhealthy to Flagsmith Feature Health.`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = flags(rest);
  if (cmd === "doctor") {
    const apiUrl = f["api-url"] ?? process.env.FLAGSMITH_API_URL;
    if (!apiUrl) {
      console.error("Provide --api-url or FLAGSMITH_API_URL");
      process.exitCode = 2;
      return;
    }
    const results = [
      checkEventsUrl(f["events-url"] ?? process.env.FLAGSMITH_EVENTS_URL, apiUrl),
      checkTimestamp(new Date()),
      checkBatchSize([]),
    ];
    const envKey = f["env-key"] ?? process.env.FLAGSMITH_ENV_KEY;
    const evUrl = f["events-url"] ?? process.env.FLAGSMITH_EVENTS_URL;
    if (envKey && evUrl) results.push(await sendProbeEvent({ eventsUrl: evUrl, envKey }));
    else console.log("(Skipping live probe: pass --env-key and --events-url to send a synthetic event.)\n");
    results.forEach(show);
    console.log("\nManual checklist (cannot be detected remotely):");
    MANUAL_CHECKLIST.forEach((m) => console.log(`  [ ] ${m}`));
    process.exitCode = results.some((r) => r.severity === "fail") ? 1 : 0;
    return;
  } else if (cmd === "plan") {
    const r = plan({ baseline: Number(f.baseline), relativeLift: Number(f.lift), dailyVisitors: Number(f.daily), arms: f.arms ? Number(f.arms) : 2 });
    console.log(`Per arm: ${r.perArm}\nTotal: ${r.total}\nEstimated days: ${r.days}\n(Rough frequentist estimate; Flagsmith's engine is Bayesian.)`);
  } else if (cmd === "guard") {
    const d = evaluateGuardrail(
      { arm: f.arm ?? "variant", exposures: Number(f.exposures), badEvents: Number(f.bad) },
      { maxBadRate: Number(f["max-rate"] ?? 0.05), minExposures: Number(f.min ?? 100) },
    );
    console.log(`${d.breached ? "BREACH" : "OK"} (${d.arm}): ${d.reason}`);
    const hook = f["webhook-url"] ?? process.env.FLAGSMITH_HEALTH_WEBHOOK;
    const sampleOk = Number(f.exposures) >= Number(f.min ?? 100);
    if (hook && f.feature && sampleOk) {
      const r = await postHealth(hook, buildHealthPayload(d, f.feature, { environment: f.environment }));
      console.log(`Feature Health: reported ${d.breached ? "unhealthy" : "healthy"} for "${f.feature}" -> HTTP ${r.status}${r.ok ? "" : " " + r.text}`);
    } else if (hook && !f.feature) console.log("Feature Health: pass --feature <flag name> to report.");
    process.exitCode = d.breached ? 1 : 0;
    return;
  } else usage();
}
main();
