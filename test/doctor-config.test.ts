import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const execFileAsync = promisify(execFile);
const ENV_KEYS = ["FLAGSMITH_API_URL", "FLAGSMITH_EVENTS_URL", "FLAGSMITH_ENV_KEY"];

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "flight-check-config-test-"));
}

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

test("doctor with no config points to init and exits 2", async () => {
  const result = await runCli(["doctor"], tempDir());
  assert.equal(result.status, 2, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split("\n"), [
    "Getting started: no Flight Check config found.",
    "Run `npx @hkarthi10/flagsmith-flight-check init` to create one, then run `npx @hkarthi10/flagsmith-flight-check` again.",
    "Environment variables are for CI; local setup lives in .env.",
  ]);
});
