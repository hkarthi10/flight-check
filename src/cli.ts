#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { plan } from "./plan.js";
import { runGuard } from "./guard-command.js";
import { loadDoctorConfig } from "./config.js";
import { formatDoctorJson, formatDoctorText, runDoctor } from "./doctor.js";
import { runInit } from "./init.js";

export interface CliIO {
  log?: (line: string) => void;
  error?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  fetchImpl?: typeof fetch;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
}

function flags(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq > 2) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      const name = arg.slice(2);
      out[name] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    }
  }
  return out;
}

function usage(): string {
  return `npx @hkarthi10/flagsmith-flight-check [doctor] [options]

  No subcommand runs doctor with config from: CLI flags, FLAGSMITH_* env vars
  (including .env), then ./flight-check.json.

  --ci       Plain output, no prompts, exit 1 on any FAIL
  --json     Machine-readable doctor results
  init [--yes]  Prompt for URLs and key, write .env, then optionally run doctor;
                --yes or no TTY writes flight-check.json placeholders instead

  doctor [--api-url <url>] [--events-url <url>] [--env-key <key>]
      Check a Flagsmith Experimentation setup, including a synthetic event probe.
  plan --baseline 0.05 --lift 0.2 --daily 400 [--arms 2]
      Estimate sample size and days to a decision.
  guard --from-json <tally.json> [--error-arm <name>]
        or --exposures 500 --bad 40 [--arm variant_b]
        [--max-rate 0.05] [--min 100]
        [--feature checkout_button --webhook-url <Feature Health webhook> [--environment Development]]
      Evaluate guardrails per arm; with --webhook-url, report healthy/unhealthy to Feature Health.`;
}

export async function runCli(argv: string[], io: CliIO = {}): Promise<number> {
  const log = io.log ?? console.log;
  const error = io.error ?? console.error;
  const [first, ...rest] = argv;
  const isCommand = first !== undefined && !first.startsWith("-");
  const cmd = isCommand ? first : "doctor";
  const args = isCommand ? rest : argv;
  const f = flags(args);
  const ci = f.ci === true || f.ci === "true";
  const json = f.json === true || f.json === "true";

  if (cmd === "init") {
    return runInit(
      {
        cwd: io.cwd,
        force: f.force === true || f.force === "true",
        yes: f.yes === true || f.yes === "true",
        stdin: io.stdin,
        stdout: io.stdout,
        runCheck: () => runCli(["doctor"], io),
      },
      { log, error },
    );
  }

  if (cmd === "doctor") {
    const config = await loadDoctorConfig({ flags: f, env: io.env, cwd: io.cwd });
    if (Object.values(config.sources).every((source) => source === "none")) {
      log(
        [
          "Getting started: no Flight Check config found.",
          "Run `npx @hkarthi10/flagsmith-flight-check init` to create one, then run `npx @hkarthi10/flagsmith-flight-check` again.",
          "Environment variables are for CI; local setup lives in .env.",
        ].join("\n"),
      );
      return 2;
    }
    const report = await runDoctor(config, { fetchImpl: io.fetchImpl });
    log(json ? formatDoctorJson(report) : formatDoctorText(report, { ci }));
    return report.problems > 0 ? 1 : 0;
  }

  if (cmd === "plan") {
    const r = plan({
      baseline: Number(f.baseline),
      relativeLift: Number(f.lift),
      dailyVisitors: Number(f.daily),
      arms: f.arms ? Number(f.arms) : 2,
    });
    log(`Per arm: ${r.perArm}\nTotal: ${r.total}\nEstimated days: ${r.days}\n(Rough frequentist estimate; Flagsmith's engine is Bayesian.)`);
    return 0;
  }

  if (cmd === "guard") {
    return runGuard({
      fromJson: typeof f["from-json"] === "string" ? f["from-json"] : undefined,
      errorArm: typeof f["error-arm"] === "string" ? f["error-arm"] : undefined,
      arm: typeof f.arm === "string" ? f.arm : undefined,
      exposures: typeof f.exposures === "string" ? f.exposures : undefined,
      bad: typeof f.bad === "string" ? f.bad : undefined,
      maxRate: typeof f["max-rate"] === "string" ? f["max-rate"] : undefined,
      min: typeof f.min === "string" ? f.min : undefined,
      feature: typeof f.feature === "string" ? f.feature : undefined,
      webhookUrl: typeof f["webhook-url"] === "string" ? f["webhook-url"] : (io.env ?? process.env).FLAGSMITH_HEALTH_WEBHOOK,
      environment: typeof f.environment === "string" ? f.environment : undefined,
    }, { log, error });
  }

  error(`Unknown command "${cmd}". Run \`npx @hkarthi10/flagsmith-flight-check\` for the available commands.\n${usage()}`);
  return 2;
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry && entry === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).then(
    (code) => void (process.exitCode = code),
    (e: unknown) => {
      console.error(
        `Flight Check failed: ${(e as Error).message}. Check the command and option values, then retry; if it keeps failing, report this output.`,
      );
      process.exitCode = 1;
    },
  );
}
