// Guardrails turn simulator tallies into per-arm decisions before a bad variant ships.
// The pure functions stay easy to test offline; Admin API calls remain behind an interface
// because the live kill sequence is not wired up yet.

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

export interface TallyArmStats {
  exposures: number;
  conversions?: number;
  errors: number;
}

export function evaluateGuardrail(stats: ArmStats, cfg: GuardrailConfig): GuardrailDecision {
  const rate = stats.exposures === 0 ? 0 : stats.badEvents / stats.exposures;
  if (stats.exposures < cfg.minExposures)
    return { arm: stats.arm, breached: false, rate, reason: `Only ${stats.exposures} exposures; need ${cfg.minExposures} before judging.` };
  if (rate > cfg.maxBadRate)
    return { arm: stats.arm, breached: true, rate, reason: `Bad-event rate ${(rate * 100).toFixed(1)}% exceeds ${(cfg.maxBadRate * 100).toFixed(1)}%.` };
  return { arm: stats.arm, breached: false, rate, reason: "Within guardrail." };
}

/** One decision per arm of a simulator tally file, with errors/exposures as the bad-event rate. */
export function decisionsFromTally(tally: unknown, cfg: GuardrailConfig): GuardrailDecision[] {
  const arms = (tally as { arms?: unknown } | null)?.arms;
  if (!arms || typeof arms !== "object" || Array.isArray(arms))
    throw new Error(
      'Tally JSON has no "arms" object. Use a file shaped like examples/bad-tally.sample.json (https://github.com/hkarthi10/flight-check/blob/main/examples/bad-tally.sample.json): an "arms" map keyed by arm name, each with exposures, conversions and errors.',
    );
  return Object.entries(arms).map(([arm, value]) => {
    const stats = (value ?? {}) as Partial<TallyArmStats>;
    return evaluateGuardrail(
      { arm, exposures: Number(stats.exposures ?? 0), badEvents: Number(stats.errors ?? 0) },
      cfg,
    );
  });
}

/** Prefer --error-arm, then a breached arm, then the first arm for Feature Health. */
export function pickHealthDecision(decisions: GuardrailDecision[], errorArm?: string): GuardrailDecision | undefined {
  if (!decisions.length) return undefined;
  const named = errorArm ? decisions.find((d) => d.arm.toLowerCase() === errorArm.toLowerCase()) : undefined;
  return named ?? decisions.find((d) => d.breached) ?? decisions[0];
}

/** Wire these to the Flagsmith Admin API / CLI once the endpoints are confirmed. */
export interface FlagsmithAdmin {
  // TODO: confirm endpoint + payload for lowering a variant's rollout.
  setVariantRolloutPercent(flag: string, arm: string, percent: number): Promise<void>;
  // TODO: confirm endpoint for pausing an experiment.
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
