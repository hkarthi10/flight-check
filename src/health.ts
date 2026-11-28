// Feature Health needs a report in its WebhookEvent shape so an unhealthy arm is visible
// in Flagsmith's Health tab. This module builds that payload from a guardrail decision and
// posts it to the configured Webhook provider.
import type { GuardrailDecision } from "./guard.js";

export interface HealthPayload {
  feature: string;
  status: "healthy" | "unhealthy";
  environment?: string;
  reason?: {
    text_blocks?: { text: string; title?: string }[];
    url_blocks?: { url: string; title?: string }[];
  };
}

export function buildHealthPayload(
  d: GuardrailDecision,
  feature: string,
  opts: { environment?: string; dashboardUrl?: string } = {},
): HealthPayload {
  const payload: HealthPayload = {
    feature,
    status: d.breached ? "unhealthy" : "healthy",
    reason: {
      text_blocks: [
        { title: `Flight Check guardrail: ${d.arm}`, text: `Arm ${d.arm}: ${d.reason} (bad-event rate ${(d.rate * 100).toFixed(1)}%)` },
      ],
      ...(opts.dashboardUrl ? { url_blocks: [{ title: "Experiment results", url: opts.dashboardUrl }] } : {}),
    },
  };
  if (opts.environment) payload.environment = opts.environment;
  return payload;
}

export async function postHealth(
  webhookUrl: string,
  payload: HealthPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { ok: res.ok, status: res.status, text: (await res.text()).slice(0, 200) };
}
