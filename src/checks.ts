// Offline checks catch setup mistakes before any traffic is sent. They encode the
// documented Flagsmith event limits and the Cloud-versus-self-hosted events URL trap
// so doctor can fail fast without needing a running server.

export type Severity = "ok" | "info" | "warn" | "fail" | "skip";
export interface CheckResult {
  name: string;
  severity: Severity;
  message: string;
  hint?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_PAST_MS = 10 * DAY_MS; // events older than 10 days are rejected
export const MAX_FUTURE_MS = DAY_MS; // events more than 24h ahead are rejected
export const MAX_BATCH_BYTES = 2 * 1024 * 1024; // batches over 2 MiB are rejected whole

/** SDKs append `v1/events` to the configured events URL. */
export function eventsEndpoint(eventsUrl: string): string {
  return eventsUrl.replace(/\/+$/, "") + "/v1/events";
}

const EVENTS_URL_HINT =
  "Set --events-url, FLAGSMITH_EVENTS_URL, or eventsUrl in flight-check.json to your self-hosted events base URL; the SDK appends v1/events.";

/** The silent-failure trap: SDKs send events to Flagsmith Cloud unless you change the URL. */
export function checkEventsUrl(eventsUrl: string | undefined, apiUrl: string | undefined): CheckResult {
  const name = "events URL";
  if (!eventsUrl) {
    return {
      name,
      severity: "fail",
      message:
        "No events URL set. SDKs default to Flagsmith Cloud, so a self-hosted app silently sends experiment events to the wrong place.",
      hint: EVENTS_URL_HINT,
    };
  }
  let host: string;
  try {
    host = new URL(eventsUrl).hostname;
  } catch {
    return { name, severity: "fail", message: `Events URL is not a valid URL: ${eventsUrl}`, hint: EVENTS_URL_HINT };
  }
  let apiHost: string | undefined;
  try {
    apiHost = apiUrl ? new URL(apiUrl).hostname : undefined;
  } catch {
    apiHost = undefined;
  }
  if (/(^|\.)flagsmith\.com$/.test(host) && apiHost && !/(^|\.)flagsmith\.com$/.test(apiHost)) {
    return {
      name,
      severity: "fail",
      message: `Events URL points at Flagsmith Cloud (${host}) but your API is self-hosted (${apiHost}).`,
      hint: EVENTS_URL_HINT,
    };
  }
  return { name, severity: "ok", message: `Events will be sent to ${eventsEndpoint(eventsUrl)}` };
}

export function checkTimestamp(ts: Date, now: Date = new Date()): CheckResult {
  const name = "event timestamp";
  const delta = ts.getTime() - now.getTime();
  if (delta < -MAX_PAST_MS)
    return {
      name,
      severity: "fail",
      message: "Timestamp is more than 10 days in the past; the event would be rejected.",
      hint: "Send events from a clock within 10 days of the server; rejected uploads are eventually dropped.",
    };
  if (delta > MAX_FUTURE_MS)
    return {
      name,
      severity: "fail",
      message: "Timestamp is more than 24 hours in the future; the event would be rejected.",
      hint: "Check the client clock and send fresh events (at most 24 hours ahead).",
    };
  return {
    name,
    severity: "info",
    message: "Reminder: events older than 10 days or more than 24h ahead are rejected.",
  };
}

export function checkBatchSize(payload: unknown): CheckResult {
  const name = "batch size";
  const bytes = Buffer.byteLength(JSON.stringify(payload));
  if (bytes > MAX_BATCH_BYTES)
    return {
      name,
      severity: "fail",
      message: `Batch is ${bytes} bytes; batches over 2 MiB are rejected whole.`,
      hint: "Split event batches below 2 MiB before flushing.",
    };
  if (bytes > MAX_BATCH_BYTES * 0.8)
    return {
      name,
      severity: "warn",
      message: `Batch is ${bytes} bytes, close to the 2 MiB limit.`,
      hint: "Consider flushing smaller batches.",
    };
  return { name, severity: "info", message: "Reminder: batches over 2 MiB are rejected." };
}

/** Things that cannot be detected remotely; print as a manual checklist. */
export const MANUAL_CHECKLIST = [
  "EXPERIMENTATION_ENABLED=true is set on the API (otherwise the Warehouse tab does not appear).",
  "Storage mode chosen: Flagsmith Postgres (evaluation only) or your own warehouse (needs ingestion service, Kafka, delivery).",
  "SDK initialised with enableEvents: true and an identified user.",
  "Flags read via getExperimentFlag (plain getValue records no exposure).",
];
