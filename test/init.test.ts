import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runInit } from "../src/init.js";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const execFileAsync = promisify(execFile);
const ENV_KEYS = ["FLAGSMITH_API_URL", "FLAGSMITH_EVENTS_URL", "FLAGSMITH_ENV_KEY"];

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ENV_KEYS) delete env[key];
  return env;
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "flight-check-init-test-"));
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

test("interactive init writes .env, ignores it, and offers to run doctor", async () => {
  const dir = tempDir();
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  const answers = ["", "", "KEY1234", ""];
  const questions: string[] = [];
  let checks = 0;
  const code = await runInit(
    {
      cwd: dir,
      interactive: true,
      ask: async (question, opts) => {
        questions.push(`${question}${opts?.hidden ? " [hidden]" : ""}`);
        return answers.shift() ?? "";
      },
      runCheck: async () => {
        checks++;
        return 0;
      },
    },
    { log: () => {}, error: () => {} },
  );
  assert.equal(code, 0);
  assert.deepEqual(questions, [
    "API URL (default http://localhost:8000/api/v1): ",
    "Events URL (default http://localhost:8000/api/): ",
    "Environment key (required):  [hidden]",
    "Run the check now? (Y/n) ",
  ]);
  assert.equal(
    readFileSync(join(dir, ".env"), "utf8"),
    "FLAGSMITH_API_URL=http://localhost:8000/api/v1\nFLAGSMITH_EVENTS_URL=http://localhost:8000/api/\nFLAGSMITH_ENV_KEY=KEY1234\n",
  );
  assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /^node_modules\n\.env\n$/);
  assert.equal(checks, 1);
});

test("init --yes keeps writing placeholders rather than prompting", async () => {
  const dir = tempDir();
  const result = await runCli(["init", "--yes"], dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(join(dir, "flight-check.json"), "utf8"), /YOUR_CLIENT_SIDE_ENV_KEY/);
  assert.equal(existsSync(join(dir, ".env")), false);
});
