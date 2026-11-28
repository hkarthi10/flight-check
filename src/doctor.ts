import { checkBatchSize, checkEventsUrl, checkTimestamp, MANUAL_CHECKLIST, type CheckResult } from "./checks.js";
import { maskEnvKey, type ConfigSource, type DoctorConfig } from "./config.js";
import { sendProbeEvent } from "./roundtrip.js";

export interface DoctorOptions {
  now?: Date;
  fetchImpl?: typeof fetch;
}

export interface DoctorReport {
  verdict: string;
  problems: number;
  results: CheckResult[];
  manualChecklist: string[];
  config: {
    apiUrl?: string;
    eventsUrl?: string;
    envKeyPreview?: string;
    sources: Record<"apiUrl" | "eventsUrl" | "envKey", ConfigSource>;
  };
}

const API_TIMEOUT_MS = 3000;

async function checkApiReachable(url: string, fetchImpl: typeof fetch): Promise<CheckResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    await fetchImpl(url, { method: "GET", signal: controller.signal });
    return { name: "API reachability", severity: "ok", message: `HTTP response from ${url}.` };
  } catch {
    return {
      name: "API reachability",
      severity: "fail",
      message: `Cannot reach ${url}. Is Flagsmith running? (try: docker ps)`,
    };
  } finally {
    clearTimeout(timer);
  }
}

const SOURCE_LABEL: Record<ConfigSource, string> = {
  flag: "flag",
  env: "env",
  ".env": ".env",
  "flight-check.json": "flight-check.json",
  none: "missing",
};

export async function runDoctor(config: DoctorConfig, opts: DoctorOptions = {}): Promise<DoctorReport> {
  const results: CheckResult[] = [];
  let apiCheck: CheckResult | undefined;
  if (!config.apiUrl) {
    results.push({
      name: "API URL",
      severity: "fail",
      message: "No API URL configured.",
      hint: "Set --api-url, FLAGSMITH_API_URL, or apiUrl in flight-check.json.",
    });
  } else {
    try {
      new URL(config.apiUrl);
      results.push({ name: "API URL", severity: "ok", message: `Using ${config.apiUrl}` });
      apiCheck = await checkApiReachable(config.apiUrl, opts.fetchImpl ?? fetch);
      results.push(apiCheck);
    } catch {
      results.push({
        name: "API URL",
        severity: "fail",
        message: `API URL is not a valid URL: ${config.apiUrl}`,
        hint: "Use a full URL such as http://localhost:8000/api/v1.",
      });
    }
  }

  const eventsCheck = checkEventsUrl(config.eventsUrl, config.apiUrl);
  results.push(eventsCheck);
  results.push(checkTimestamp(opts.now ?? new Date()));
  results.push(checkBatchSize([]));

  if (!config.envKey) {
    results.push({
      name: "environment key",
      severity: "fail",
      message: "No client-side environment key configured, so the live probe cannot run.",
      hint: "Set --env-key, FLAGSMITH_ENV_KEY, or envKey in flight-check.json.",
    });
  } else {
    results.push({
      name: "environment key",
      severity: "ok",
      message: `Loaded (${maskEnvKey(config.envKey)}).`,
    });
  }

  if (eventsCheck.severity === "fail") {
    results.push({
      name: "synthetic event round trip",
      severity: "skip",
      message: "not sent because the events URL check failed (your key would go to the wrong host)",
    });
  } else if (apiCheck?.severity === "fail") {
    results.push({
      name: "synthetic event round trip",
      severity: "skip",
      message: "not sent because the API is not reachable",
    });
  } else if (config.eventsUrl && config.envKey) {
    results.push(await sendProbeEvent({ eventsUrl: config.eventsUrl, envKey: config.envKey, fetchImpl: opts.fetchImpl }));
  } else {
    results.push({
      name: "synthetic event round trip",
      severity: "warn",
      message: "Skipped: an events URL and environment key are both required.",
    });
  }

  const problems = results.filter((r) => r.severity === "fail").length;
  const noun = problems === 1 ? "problem" : "problems";
  return {
    verdict: problems === 0 ? "RESULT: READY" : `RESULT: NOT READY (${problems} ${noun})`,
    problems,
    results,
    manualChecklist: [...MANUAL_CHECKLIST],
    config: {
      apiUrl: config.apiUrl,
      eventsUrl: config.eventsUrl,
      envKeyPreview: maskEnvKey(config.envKey),
      sources: { ...config.sources },
    },
  };
}

export function formatDoctorText(report: DoctorReport, opts: { ci?: boolean } = {}): string {
  const plain = opts.ci === true || !process.stdout.isTTY;
  const ansi = plain
    ? { pass: "", warn: "", fail: "", reset: "" }
    : { pass: "\x1b[32m", warn: "\x1b[33m", fail: "\x1b[31m", reset: "\x1b[0m" };
  const icon = {
    ok: `${ansi.pass}PASS${ansi.reset}`,
    info: "INFO",
    warn: `${ansi.warn}WARN${ansi.reset}`,
    fail: `${ansi.fail}FAIL${ansi.reset}`,
    skip: "SKIP",
  };
  const c = report.config;
  const line = (value: string | undefined, source: ConfigSource) => `${value ?? "(missing)"} (${SOURCE_LABEL[source]})`;
  const lines = [
    `Flight Check doctor${opts.ci ? " (CI)" : ""}`,
    `Config: apiUrl=${line(c.apiUrl, c.sources.apiUrl)} | eventsUrl=${line(c.eventsUrl, c.sources.eventsUrl)} | envKey=${line(c.envKeyPreview, c.sources.envKey)}`,
    "",
  ];
  for (const r of report.results) {
    lines.push(`[${icon[r.severity]}] ${r.name}: ${r.message}`);
    if (r.severity === "fail" && r.hint) lines.push(`  Fix: ${r.hint}`);
  }
  lines.push("", "Manual checklist (cannot be detected remotely):");
  report.manualChecklist.forEach((m) => lines.push(`  [ ] ${m}`));
  lines.push("", report.verdict);
  return lines.join("\n");
}

export function formatDoctorJson(report: DoctorReport): string {
  return JSON.stringify(
    {
      verdict: report.verdict,
      ready: report.problems === 0,
      problems: report.problems,
      config: report.config,
      results: report.results,
      manualChecklist: report.manualChecklist,
    },
    null,
    2,
  );
}
