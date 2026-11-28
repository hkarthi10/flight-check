import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDoctorConfig } from "../src/config.js";
import { formatDoctorText, runDoctor } from "../src/doctor.js";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const ENV_KEYS = ["FLAGSMITH_API_URL", "FLAGSMITH_EVENTS_URL", "FLAGSMITH_ENV_KEY"];

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
}

async function withCleanEnv<T>(fn: () => Promise<T>): Promise<T> {
  const saved = ENV_KEYS.map((key) => [key, process.env[key]] as const);
  for (const key of ENV_KEYS) delete process.env[key];
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "flight-check-test-"));
}

const execFileAsync = promisify(execFile);

async function runCli(args: string[], cwd: string): Promise<{ status: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI, ...args], {
      cwd,
      env: cleanEnv(),
      encoding: "utf8",
      timeout: 10000,
    });
    return { status: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { status: typeof err.code === "number" ? err.code : 1, stdout: err.stdout ?? "", stderr: err.stderr ?? String(e) };
  }
}

async function serveProbe(): Promise<{ url: string; apiUrl: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    req.resume();
    res.statusCode = 202;
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/api/`,
    apiUrl: `http://127.0.0.1:${port}/api/v1/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("config precedence: flags, env vars, .env, then flight-check.json", async () => {
  await withCleanEnv(async () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "flight-check.json"),
      JSON.stringify({ apiUrl: "http://json.test/api/v1", eventsUrl: "http://json-events.test/api/", envKey: "JSONKEY" }),
    );
    writeFileSync(
      join(dir, ".env"),
      "FLAGSMITH_API_URL=http://dotenv.test/api/v1\nFLAGSMITH_EVENTS_URL=http://dotenv-events.test/api/\nFLAGSMITH_ENV_KEY=DOTENVKEY\n",
    );

    const fromEnv = await loadDoctorConfig({
      cwd: dir,
      env: {
        FLAGSMITH_API_URL: "http://env.test/api/v1",
        FLAGSMITH_EVENTS_URL: "http://env-events.test/api/",
        FLAGSMITH_ENV_KEY: "ENVKEY",
      },
    });
    assert.equal(fromEnv.apiUrl, "http://env.test/api/v1");
    assert.equal(fromEnv.sources.apiUrl, "env");
    assert.equal(fromEnv.envKey, "ENVKEY");

    const fromFlags = await loadDoctorConfig({ cwd: dir, env: {}, flags: { "api-url": "http://flag.test/api/v1" } });
    assert.equal(fromFlags.apiUrl, "http://flag.test/api/v1");
    assert.equal(fromFlags.sources.apiUrl, "flag");
    assert.equal(fromFlags.eventsUrl, "http://dotenv-events.test/api/");
    assert.equal(fromFlags.sources.eventsUrl, ".env");

    const fromDotEnv = await loadDoctorConfig({ cwd: dir, env: {} });
    assert.equal(fromDotEnv.apiUrl, "http://dotenv.test/api/v1");
    assert.equal(fromDotEnv.envKey, "DOTENVKEY");

    rmSync(join(dir, ".env"));
    const fromJson = await loadDoctorConfig({ cwd: dir, env: {} });
    assert.equal(fromJson.apiUrl, "http://json.test/api/v1");
    assert.equal(fromJson.sources.apiUrl, "flight-check.json");
    assert.equal(fromJson.envKey, "JSONKEY");
  });
});

test("doctor prints fix hints and ends with a verdict line", async () => {
  const config = {
    apiUrl: "http://127.0.0.1:1/api/v1",
    sources: { apiUrl: "flag" as const, eventsUrl: "none" as const, envKey: "none" as const },
  };
  const failing = await runDoctor(config, { fetchImpl: async () => new Response(null, { status: 202 }) });
  const text = formatDoctorText(failing, { ci: true });
  assert.match(text, /\[FAIL\] events URL/);
  assert.match(text, /Fix: Set --events-url/);
  assert.equal(text.trimEnd().split("\n").at(-1), "RESULT: NOT READY (2 problems)");

  const ready = await runDoctor(
    {
      apiUrl: config.apiUrl,
      eventsUrl: "http://127.0.0.1:1/api/",
      envKey: "ABCD1234",
      sources: { apiUrl: "flag", eventsUrl: "flag", envKey: "flag" },
    },
    { fetchImpl: async () => new Response(null, { status: 202 }) },
  );
  const readyText = formatDoctorText(ready, { ci: true });
  assert.match(readyText, /\[INFO\] event timestamp: Reminder: events older than 10 days or more than 24h ahead are rejected\./);
  assert.match(readyText, /\[INFO\] batch size: Reminder: batches over 2 MiB are rejected\./);
  assert.equal(ready.problems, 0);
  assert.equal(readyText.trimEnd().split("\n").at(-1), "RESULT: READY");
});

test("doctor skips the live probe when the events URL check fails", async () => {
  const urls: string[] = [];
  const report = await runDoctor(
    {
      apiUrl: "http://127.0.0.1:1/api/v1",
      eventsUrl: "https://events.api.flagsmith.com/",
      envKey: "ABCD1234",
      sources: { apiUrl: "flag", eventsUrl: "flag", envKey: "flag" },
    },
    {
      fetchImpl: async (input) => {
        urls.push(String(input));
        return new Response(null, { status: 202 });
      },
    },
  );
  assert.equal(urls.length, 1);
  assert.match(urls[0], /127\.0\.0\.1:1\/api\/v1/);
  assert.equal(report.problems, 1);
  const probe = report.results.find((r) => r.name === "synthetic event round trip");
  assert.equal(probe?.severity, "skip");
  assert.equal(probe?.message, "not sent because the events URL check failed (your key would go to the wrong host)");
  const text = formatDoctorText(report, { ci: true });
  assert.match(
    text,
    /\[SKIP\] synthetic event round trip: not sent because the events URL check failed \(your key would go to the wrong host\)/,
  );
  assert.match(text, /RESULT: NOT READY \(1 problem\)/);
});

test("--json reports a skipped probe without counting it as a problem", async () => {
  const server = await serveProbe();
  try {
    const result = await runCli(
      [
        "--json",
        "--api-url",
        server.apiUrl,
        "--events-url",
        "https://events.api.flagsmith.com/",
        "--env-key",
        "KEY1234",
      ],
      tempDir(),
    );
    assert.equal(result.status, 1, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.problems, 1);
    assert.equal(parsed.results.find((r: { name: string }) => r.name === "synthetic event round trip").severity, "skip");
    assert.doesNotMatch(result.stdout, /KEY1234/);
  } finally {
    await server.close();
  }
});

test("--ci is plain, masks the key, and exits 1 only when a check fails", async () => {
  const server = await serveProbe();
  const dir = tempDir();
  try {
    const good = await runCli(
      ["--ci", "--api-url", server.apiUrl, "--events-url", server.url, "--env-key", "KEY1234"],
      dir,
    );
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.match(good.stdout, /RESULT: READY/);
    assert.doesNotMatch(good.stdout, /\u001b\[/);
    assert.doesNotMatch(good.stdout, /KEY1234/);
    assert.match(good.stdout, /envKey=KEY1… \(flag\)/);

    const bad = await runCli(["--ci", "--api-url", "http://127.0.0.1:1/api/v1"], dir);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /RESULT: NOT READY \(\d+ problems\)/);
    assert.match(bad.stdout, /Fix:/);
    assert.doesNotMatch(bad.stdout, /\u001b\[/);
  } finally {
    await server.close();
  }
});

test("--json emits machine-readable doctor results without the env key", async () => {
  const server = await serveProbe();
  const dir = tempDir();
  try {
    const result = await runCli(
      ["--json", "--api-url", server.apiUrl, "--events-url", server.url, "--env-key", "KEY1234"],
      dir,
    );
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.verdict, "RESULT: READY");
    assert.equal(parsed.ready, true);
    assert.equal(parsed.problems, 0);
    assert.equal(parsed.config.envKeyPreview, "KEY1…");
    assert.equal(Array.isArray(parsed.results), true);
    assert.doesNotMatch(result.stdout, /KEY1234/);
  } finally {
    await server.close();
  }
});
