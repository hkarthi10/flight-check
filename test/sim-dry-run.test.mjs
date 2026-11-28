import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const SIM = fileURLToPath(new URL("../sim/simulate.mjs", import.meta.url));
const execFileAsync = promisify(execFile);
const FETCH_LOG_MODULE = `import { appendFileSync } from "node:fs";
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  appendFileSync(process.env.FETCH_LOG, JSON.stringify({ url, method: init?.method ?? "GET" }) + "\\n");
  return originalFetch(input, init);
};
`;

async function serveFlags() {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          traits: [],
          flags: [
            {
              feature: { id: 1, name: "checkout_button", type: "MULTIVARIATE" },
              enabled: true,
              feature_state_value: "control",
              metadata: { experiment: { id: 7, name: "Checkout button test", in_experiment: true } },
            },
          ],
        }),
      );
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}/api/v1/`, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function serveEvents(hits) {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      hits.push(req.url);
      res.statusCode = 202;
      res.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return { url: `http://127.0.0.1:${port}/api/`, port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("--dry-run tallies locally and sends no events anywhere", async () => {
  const flags = await serveFlags();
  const eventsHits = [];
  const events = await serveEvents(eventsHits);
  const dir = mkdtempSync(join(tmpdir(), "flight-check-dry-"));
  const preload = join(dir, "fetch-log.mjs");
  const fetchLog = join(dir, "fetch.log");
  const tallyPath = join(dir, "dry-tally.json");
  writeFileSync(preload, FETCH_LOG_MODULE);
  const users = 4;

  try {
    const env = { ...process.env, FETCH_LOG: fetchLog };
    delete env.FLAGSMITH_ENV_KEY;
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [
        "--import",
        pathToFileURL(preload).href,
        SIM,
        "--env-key",
        "KEY1234",
        "--flag",
        "checkout_button",
        "--users",
        String(users),
        "--api",
        flags.url,
        "--events-url",
        events.url,
        "--rates",
        "control=1",
        "--errors",
        "control=1",
        "--seed",
        "42",
        "--json",
        tallyPath,
        "--dry-run",
      ],
      { cwd: dir, env, encoding: "utf8", timeout: 15000 },
    );
    assert.equal(stderr, "");
    const lines = stdout.trimEnd().split("\n");
    assert.equal(lines[0], "DRY RUN: no events were sent");
    assert.equal(lines.at(-1), "DRY RUN: no events were sent");
    assert.match(stdout, /"inExperiment":true/);

    const tally = JSON.parse(readFileSync(tallyPath, "utf8"));
    const total = (field) => Object.values(tally.arms).reduce((sum, arm) => sum + arm[field], 0);
    assert.equal(total("exposures"), users);
    assert.equal(total("conversions"), users);
    assert.equal(total("errors"), users);

    const requests = readFileSync(fetchLog, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    assert.ok(requests.length >= users, `expected flag fetches, got ${requests.length}`);
    assert.equal(requests.some((r) => r.url.includes("/v1/events") || r.url.includes(`:${events.port}/`)), false);
    assert.deepEqual(eventsHits, []);
  } finally {
    await flags.close();
    await events.close();
  }
});
