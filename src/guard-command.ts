import { readFile } from "node:fs/promises";
import { decisionsFromTally, evaluateGuardrail, pickHealthDecision, type GuardrailConfig, type GuardrailDecision } from "./guard.js";
import { buildHealthPayload, postHealth, type HealthPayload } from "./health.js";

export interface GuardFlags {
  fromJson?: string;
  errorArm?: string;
  arm?: string;
  exposures?: string;
  bad?: string;
  maxRate?: string;
  min?: string;
  feature?: string;
  webhookUrl?: string;
  environment?: string;
}

export interface GuardDeps {
  readFile?: (path: string) => Promise<string>;
  post?: (url: string, payload: HealthPayload) => Promise<{ ok: boolean; status: number; text: string }>;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

export async function runGuard(f: GuardFlags, deps: GuardDeps = {}): Promise<number> {
  const read = deps.readFile ?? ((path: string) => readFile(path, "utf8"));
  const post = deps.post ?? postHealth;
  const log = deps.log ?? console.log;
  const error = deps.error ?? console.error;
  const cfg: GuardrailConfig = {
    maxBadRate: Number(f.maxRate ?? 0.05),
    minExposures: Number(f.min ?? 100),
  };

  let decisions: GuardrailDecision[];
  try {
    decisions = f.fromJson
      ? decisionsFromTally(JSON.parse(await read(f.fromJson)), cfg)
      : [
          evaluateGuardrail(
            { arm: f.arm ?? "variant", exposures: Number(f.exposures), badEvents: Number(f.bad) },
            cfg,
          ),
        ];
  } catch (e) {
    error(`Could not read guardrail input: ${(e as Error).message}`);
    return 1;
  }

  decisions.forEach((d) => log(`${d.breached ? "BREACH" : "OK"} (${d.arm}): ${d.reason}`));

  if (f.webhookUrl && f.feature) {
    const report = pickHealthDecision(decisions, f.errorArm);
    if (report) {
      const r = await post(f.webhookUrl, buildHealthPayload(report, f.feature, { environment: f.environment }));
      log(`Feature Health: reported ${report.breached ? "unhealthy" : "healthy"} for "${f.feature}" -> HTTP ${r.status}${r.ok ? "" : " " + r.text}`);
    } else error("Feature Health: no arms to report.");
  } else if (f.webhookUrl && !f.feature) {
    log("Feature Health: pass --feature <flag name> to report.");
  }
  return decisions.some((d) => d.breached) ? 1 : 0;
}
