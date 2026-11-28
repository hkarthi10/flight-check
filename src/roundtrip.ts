// Live probe: sends one custom event to the events endpoint exactly the way the
// Flagsmith JS client 12.4.0 does (POST {events:[...]} + X-Environment-Key header).
// Payload shape verified from the SDK source; server acceptance is verified by running this.
import { eventsEndpoint, type CheckResult } from "./checks.js";

export interface ProbeOptions {
  eventsUrl: string;
  envKey: string;
  fetchImpl?: typeof fetch;
}

export async function sendProbeEvent(opts: ProbeOptions): Promise<CheckResult> {
  const name = "synthetic event round trip";
  const f = opts.fetchImpl ?? fetch;
  const endpoint = eventsEndpoint(opts.eventsUrl);
  const probeHint =
    "Run doctor against your self-hosted events URL with a valid client-side environment key; check EXPERIMENTATION_ENABLED on the API if the endpoint is missing.";
  const body = {
    events: [
      {
        event: "flight_check_probe", // names starting with "$" are reserved for SDK exposures
        feature_name: null,
        identifier: "flight-check-probe",
        value: null,
        traits: null,
        metadata: { source: "flight-check" },
        timestamp: Date.now(), // the SDK sends epoch milliseconds
      },
    ],
  };
  try {
    const res = await f(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", "x-environment-key": opts.envKey },
      body: JSON.stringify(body),
    });
    if (res.ok) return { name, severity: "ok", message: `Endpoint accepted the probe (HTTP ${res.status}) at ${endpoint}` };
    const text = (await res.text()).slice(0, 200);
    const hint =
      res.status === 404
        ? " Wrong events URL, or Experimentation is not enabled on the server."
        : res.status === 401 || res.status === 403
          ? " In SDK 12.6 a 401/403 disables event tracking for that client and drops its events."
          : "";
    return { name, severity: "fail", message: `HTTP ${res.status} from ${endpoint}.${hint} ${text}`.trim(), hint: probeHint };
  } catch (e) {
    return {
      name,
      severity: "fail",
      message: `SDK 12.6 keeps events for retry on network errors, but they never arrive until the endpoint is reachable (${endpoint}: ${(e as Error).message})`,
      hint: probeHint,
    };
  }
}
