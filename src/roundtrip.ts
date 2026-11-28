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
          ? " Check the environment key."
          : "";
    return { name, severity: "fail", message: `HTTP ${res.status} from ${endpoint}.${hint} ${text}`.trim() };
  } catch (e) {
    return {
      name,
      severity: "fail",
      message: `Could not reach ${endpoint}: ${(e as Error).message}. The SDK would retry, then silently drop the batch.`,
    };
  }
}
