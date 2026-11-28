import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDoctorText, runDoctor } from "../src/doctor.js";

test("doctor reports unreachable API and skips the live probe", async () => {
  const urls: string[] = [];
  const apiUrl = "http://127.0.0.1:1/api/v1";
  const report = await runDoctor(
    {
      apiUrl,
      eventsUrl: "http://127.0.0.1:1/api/",
      envKey: "KEY1234",
      sources: { apiUrl: "flag", eventsUrl: "flag", envKey: "flag" },
    },
    {
      fetchImpl: async (input) => {
        urls.push(String(input));
        throw new Error("ECONNREFUSED");
      },
    },
  );
  assert.deepEqual(urls, [apiUrl]);
  const reachability = report.results.find((r) => r.name === "API reachability");
  assert.equal(reachability?.severity, "fail");
  assert.equal(reachability?.message, `Cannot reach ${apiUrl}. Is Flagsmith running? (try: docker ps)`);
  assert.equal(report.results.find((r) => r.name === "synthetic event round trip")?.severity, "skip");
  const text = formatDoctorText(report, { ci: true });
  assert.ok(text.includes(`[FAIL] API reachability: ${reachability?.message}`));
});

test("API reachability accepts any HTTP response", async () => {
  const urls: string[] = [];
  const report = await runDoctor(
    {
      apiUrl: "http://127.0.0.1:1/api/v1",
      eventsUrl: "http://127.0.0.1:1/api/",
      sources: { apiUrl: "flag", eventsUrl: "flag", envKey: "none" },
    },
    {
      fetchImpl: async (input) => {
        urls.push(String(input));
        return new Response(null, { status: 500 });
      },
    },
  );
  assert.deepEqual(urls, ["http://127.0.0.1:1/api/v1"]);
  assert.equal(report.results.find((r) => r.name === "API reachability")?.severity, "ok");
});
