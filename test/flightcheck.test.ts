import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBatchSize, checkEventsUrl, checkTimestamp, eventsEndpoint } from "../src/checks.js";
import { plan, samplePerArm } from "../src/plan.js";
import { decisionsFromTally, evaluateGuardrail, killVariant, pickHealthDecision, type FlagsmithAdmin } from "../src/guard.js";
import { runGuard } from "../src/guard-command.js";
import { buildHealthPayload, postHealth, type HealthPayload } from "../src/health.js";

test("events URL: missing defaults to Cloud -> fail", () => {
  assert.equal(checkEventsUrl(undefined, "http://localhost:8000/api/v1").severity, "fail");
});
test("events URL: Cloud host with self-hosted API -> fail", () => {
  assert.equal(checkEventsUrl("https://events.api.flagsmith.com", "http://localhost:8000/api/v1").severity, "fail");
});
test("events URL: self-hosted -> ok", () => {
  assert.equal(checkEventsUrl("http://localhost:8000/api/", "http://localhost:8000/api/v1").severity, "ok");
  assert.equal(eventsEndpoint("http://localhost:8000/api/"), "http://localhost:8000/api/v1/events");
});
test("timestamp window", () => {
  const now = new Date("2026-11-28T00:00:00Z");
  const info = checkTimestamp(new Date("2026-11-27T00:00:00Z"), now);
  assert.equal(info.severity, "info");
  assert.match(info.message, /events older than 10 days or more than 24h ahead are rejected/);
  assert.equal(checkTimestamp(new Date("2026-11-10T00:00:00Z"), now).severity, "fail");
  assert.equal(checkTimestamp(new Date("2026-11-30T00:00:00Z"), now).severity, "fail");
});
test("batch size", () => {
  const info = checkBatchSize([{ a: 1 }]);
  assert.equal(info.severity, "info");
  assert.match(info.message, /batches over 2 MiB are rejected/);
  assert.equal(checkBatchSize(["x".repeat(3 * 1024 * 1024)]).severity, "fail");
});
test("plan: 5% baseline, +20% lift is ~8k per arm", () => {
  const n = samplePerArm(0.05, 0.2);
  assert.ok(n > 7000 && n < 9500, `got ${n}`);
  assert.equal(plan({ baseline: 0.05, relativeLift: 0.2, dailyVisitors: 1000 }).total, n * 2);
});
test("guardrail decisions", () => {
  const cfg = { maxBadRate: 0.05, minExposures: 100 };
  assert.equal(evaluateGuardrail({ arm: "b", exposures: 50, badEvents: 40 }, cfg).breached, false);
  assert.equal(evaluateGuardrail({ arm: "b", exposures: 500, badEvents: 40 }, cfg).breached, true);
  assert.equal(evaluateGuardrail({ arm: "b", exposures: 500, badEvents: 10 }, cfg).breached, false);
});
test("tally JSON yields one decision per arm and picks the breached arm", () => {
  const tally = {
    flag: "checkout_button",
    event: "purchase",
    arms: {
      control: { exposures: 500, conversions: 50, errors: 10 },
      Variant_1: { exposures: 500, conversions: 90, errors: 120 },
    },
    generatedAt: "2026-11-28T00:00:00.000Z",
  };
  const decisions = decisionsFromTally(tally, { maxBadRate: 0.05, minExposures: 100 });
  assert.deepEqual(
    decisions.map((d) => [d.arm, d.breached, d.rate]),
    [
      ["control", false, 0.02],
      ["Variant_1", true, 0.24],
    ],
  );
  assert.equal(pickHealthDecision(decisions)?.arm, "Variant_1");
  assert.equal(pickHealthDecision(decisions, "variant_1")?.arm, "Variant_1");
});

test("guard --from-json prints one line per arm and exits 1 on breach", async () => {
  const lines: string[] = [];
  const code = await runGuard(
    { fromJson: "tally.json" },
    {
      readFile: async () =>
        JSON.stringify({ arms: { control: { exposures: 200, errors: 2 }, Variant_1: { exposures: 200, errors: 60 } } }),
      log: (line) => void lines.push(line),
    },
  );
  assert.equal(code, 1);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^OK \(control\):/);
  assert.match(lines[1], /^BREACH \(Variant_1\):/);
});

test("guard --exposures/--bad mode still works", async () => {
  const lines: string[] = [];
  const code = await runGuard({ exposures: "500", bad: "40", arm: "variant_b" }, { log: (line) => void lines.push(line) });
  assert.equal(code, 1);
  assert.match(lines[0], /^BREACH \(variant_b\):/);
});

test("kill order: rollout to 0 BEFORE pause", async () => {
  const calls: string[] = [];
  const admin: FlagsmithAdmin = {
    setVariantRolloutPercent: async () => void calls.push("rollout0"),
    pauseExperiment: async () => void calls.push("pause"),
  };
  await killVariant(admin, "feed_layout", "variant_b", "exp1");
  assert.deepEqual(calls, ["rollout0", "pause"]);
});

import http from "node:http";
import { sendProbeEvent } from "../src/roundtrip.js";

function serve(status: number): Promise<{ url: string; close: () => void; seen: () => any }> {
  let seen: any = null;
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        seen = { url: req.url, key: req.headers["x-environment-key"], body: JSON.parse(b) };
        res.statusCode = status;
        res.end("{}");
      });
    });
    srv.listen(0, () => {
      const port = (srv.address() as any).port;
      resolve({ url: `http://localhost:${port}/api/`, close: () => srv.close(), seen: () => seen });
    });
  });
}

test("probe: accepted endpoint -> ok and request shaped like the SDK's", async () => {
  const s = await serve(202);
  const r = await sendProbeEvent({ eventsUrl: s.url, envKey: "KEY1" });
  s.close();
  assert.equal(r.severity, "ok");
  assert.equal(s.seen().url, "/api/v1/events");
  assert.equal(s.seen().key, "KEY1");
  assert.equal(s.seen().body.events[0].event, "flight_check_probe");
  assert.equal(typeof s.seen().body.events[0].timestamp, "number");
});
const AUTH_HINT = /In SDK 12\.6 a 401\/403 disables event tracking for that client and drops its events\./;

test("probe: 401 -> fail with SDK 12.6 auth hint", async () => {
  const s = await serve(401);
  const r = await sendProbeEvent({ eventsUrl: s.url, envKey: "BAD" });
  s.close();
  assert.equal(r.severity, "fail");
  assert.match(r.message, AUTH_HINT);
});
test("probe: 403 -> fail with SDK 12.6 auth hint", async () => {
  const s = await serve(403);
  const r = await sendProbeEvent({ eventsUrl: s.url, envKey: "BAD" });
  s.close();
  assert.equal(r.severity, "fail");
  assert.match(r.message, AUTH_HINT);
});
test("probe: unreachable -> fail with SDK 12.6 retry message", async () => {
  const r = await sendProbeEvent({ eventsUrl: "http://localhost:1/api/", envKey: "K" });
  assert.equal(r.severity, "fail");
  assert.match(
    r.message,
    /^SDK 12\.6 keeps events for retry on network errors, but they never arrive until the endpoint is reachable \(http:\/\/localhost:1\/api\/v1\/events/,
  );
});

test("health payload matches documented schema", () => {
  const d = { arm: "variant_b", breached: true, rate: 0.08, reason: "Bad-event rate 8.0% exceeds 5.0%." };
  const p = buildHealthPayload(d, "checkout_button", { environment: "Development" });
  assert.equal(p.feature, "checkout_button");
  assert.equal(p.status, "unhealthy");
  assert.equal(p.environment, "Development");
  assert.match(p.reason!.text_blocks![0].text, /Arm variant_b:.*8\.0%/);
  assert.equal(buildHealthPayload({ ...d, breached: false }, "x").status, "healthy");
});
test("postHealth posts JSON to the webhook", async () => {
  const s = await serve(200);
  const r = await postHealth(s.url + "hook", buildHealthPayload({ arm: "b", breached: true, rate: 0.1, reason: "r" }, "f"));
  s.close();
  assert.equal(r.ok, true);
  assert.equal(s.seen().body.status, "unhealthy");
});

test("guard reports the breached arm as unhealthy with its name in the reason", async () => {
  const posted: HealthPayload[] = [];
  const lines: string[] = [];
  const code = await runGuard(
    { fromJson: "tally.json", feature: "checkout_button", webhookUrl: "https://webhook.example.test/hook" },
    {
      readFile: async () =>
        JSON.stringify({ arms: { control: { exposures: 200, errors: 2 }, Variant_1: { exposures: 200, errors: 60 } } }),
      post: async (_url, payload) => {
        posted.push(payload);
        return { ok: true, status: 200, text: "" };
      },
      log: (line) => void lines.push(line),
    },
  );
  assert.equal(code, 1);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].status, "unhealthy");
  assert.match(posted[0].reason!.text_blocks![0].text, /Arm Variant_1:/);
  assert.match(lines.at(-1)!, /reported unhealthy/);
});

test("guard reports healthy for the --error-arm when no arm breaches", async () => {
  const posted: HealthPayload[] = [];
  const code = await runGuard(
    {
      fromJson: "tally.json",
      errorArm: "variant_1",
      feature: "checkout_button",
      webhookUrl: "https://webhook.example.test/hook",
      environment: "Development",
    },
    {
      readFile: async () =>
        JSON.stringify({ arms: { control: { exposures: 200, errors: 2 }, Variant_1: { exposures: 200, errors: 4 } } }),
      post: async (_url, payload) => {
        posted.push(payload);
        return { ok: true, status: 200, text: "" };
      },
      log: () => {},
    },
  );
  assert.equal(code, 0);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].status, "healthy");
  assert.equal(posted[0].environment, "Development");
  assert.match(posted[0].reason!.text_blocks![0].text, /Arm Variant_1:/);
});
