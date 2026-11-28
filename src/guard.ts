// Guardrail logic. The decision function is pure and tested.
// The Flagsmith calls are behind an interface so they can be wired up after the
// Friday-night spike confirms the real Admin API / CLI endpoints.

export interface ArmStats {
  arm: string;
  exposures: number;
  badEvents: number; // e.g. errors, failed payments
}

export interface GuardrailConfig {
  maxBadRate: number; // e.g. 0.05 = 5% bad events per exposure
  minExposures: number; // do not judge on tiny samples
}

export interface GuardrailDecision {
  arm: string;
  breached: boolean;
  rate: number;
  reason: string;
}

export function evaluateGuardrail(stats: ArmStats, cfg: GuardrailConfig): GuardrailDecision {
  const rate = stats.exposures === 0 ? 0 : stats.badEvents / stats.exposures;
  if (stats.exposures < cfg.minExposures)
    return { arm: stats.arm, breached: false, rate, reason: `Only ${stats.exposures} exposures; need ${cfg.minExposures} before judging.` };
  if (rate > cfg.maxBadRate)
    return { arm: stats.arm, breached: true, rate, reason: `Bad-event rate ${(rate * 100).toFixed(1)}% exceeds ${(cfg.maxBadRate * 100).toFixed(1)}%.` };
  return { arm: stats.arm, breached: false, rate, reason: "Within guardrail." };
}

/** Wire these to the Flagsmith Admin API / CLI after the spike. */
export interface FlagsmithAdmin {
  // TODO(spike): confirm endpoint + payload for lowering a variant's rollout.
  setVariantRolloutPercent(flag: string, arm: string, percent: number): Promise<void>;
  // TODO(spike): confirm endpoint for pausing an experiment.
  pauseExperiment(experimentId: string): Promise<void>;
}

/** Order matters: pausing alone keeps serving the variant (community finding), so zero the rollout first. */
export async function killVariant(admin: FlagsmithAdmin, flag: string, arm: string, experimentId: string): Promise<string[]> {
  const log: string[] = [];
  await admin.setVariantRolloutPercent(flag, arm, 0);
  log.push(`Set rollout of "${arm}" on "${flag}" to 0%`);
  await admin.pauseExperiment(experimentId);
  log.push(`Paused experiment ${experimentId}`);
  return log;
}
