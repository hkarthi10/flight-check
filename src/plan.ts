// Planning estimate using a classic two-proportion sample-size formula.
// NOTE: Flagsmith's engine is Bayesian, so treat this as a rough planning guide,
// not a promise of when Flagsmith will declare a winner.

export interface PlanInput {
  baseline: number; // baseline conversion rate, e.g. 0.05
  relativeLift: number; // minimum detectable relative lift, e.g. 0.2 for +20%
  dailyVisitors: number; // identified visitors per day entering the experiment
  arms?: number; // control + variants (default 2)
  alpha?: number; // default 0.05 (two-sided)
  power?: number; // default 0.8
}

export interface PlanResult {
  perArm: number;
  total: number;
  days: number;
}

const Z: Record<string, number> = { "0.1": 1.2816, "0.05": 1.96, "0.01": 2.5758 };
const ZP: Record<string, number> = { "0.8": 0.8416, "0.9": 1.2816, "0.95": 1.6449 };

export function samplePerArm(p1: number, relativeLift: number, alpha = 0.05, power = 0.8): number {
  if (p1 <= 0 || p1 >= 1)
    throw new Error(`Invalid baseline ${p1}: baseline must be between 0 and 1 (e.g. 0.05). Set --baseline to a decimal in that range and retry.`);
  if (relativeLift <= 0)
    throw new Error(`Invalid relativeLift ${relativeLift}: it must be greater than 0 (e.g. 0.2 for +20%). Set --lift to a positive value and retry.`);
  const za = Z[String(alpha)];
  const zb = ZP[String(power)];
  if (za === undefined || zb === undefined)
    throw new Error(
      `Unsupported alpha ${alpha} or power ${power}. Use alpha 0.1, 0.05 or 0.01 and power 0.8, 0.9 or 0.95, then retry.`,
    );
  const p2 = Math.min(p1 * (1 + relativeLift), 0.999);
  const pbar = (p1 + p2) / 2;
  const num = za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((num * num) / ((p2 - p1) * (p2 - p1)));
}

export function plan(input: PlanInput): PlanResult {
  const arms = input.arms ?? 2;
  const perArm = samplePerArm(input.baseline, input.relativeLift, input.alpha, input.power);
  const total = perArm * arms;
  if (input.dailyVisitors <= 0)
    throw new Error(`Invalid dailyVisitors ${input.dailyVisitors}: it must be greater than 0. Set --daily to a positive number and retry.`);
  return { perArm, total, days: Math.ceil(total / input.dailyVisitors) };
}
