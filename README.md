# flight-check

Self-hosted Flagsmith experiments can look healthy while their events never arrive. Flight Check probes the event pipeline on a local instance; Feature Health reporting is implemented per the documented webhook schema but not yet verified on a live instance.

```bash
npx flight-check init
npx flight-check
```

Local setup lives in `.env`; `FLAGSMITH_*` environment variables are for CI only.

```text
$ npx flight-check
Flight Check doctor
Config: apiUrl=http://localhost:8000/api/v1 (.env) | eventsUrl=http://localhost:8000/api/ (.env) | envKey=ABCD… (.env)

[PASS] API URL: Using http://localhost:8000/api/v1
[PASS] API reachability: HTTP response from http://localhost:8000/api/v1.
[PASS] events URL: Events will be sent to http://localhost:8000/api/v1/events
[INFO] event timestamp: Reminder: events older than 10 days or more than 24h ahead are rejected.
[INFO] batch size: Reminder: batches over 2 MiB are rejected.
[PASS] environment key: Loaded (ABCD…).
[PASS] synthetic event round trip: Endpoint accepted the probe (HTTP 202) at http://localhost:8000/api/v1/events

Manual checklist (cannot be detected remotely):
  [ ] EXPERIMENTATION_ENABLED=true is set on the API (otherwise the Warehouse tab does not appear).
  [ ] Storage mode chosen: Flagsmith Postgres (evaluation only) or your own warehouse.
  [ ] SDK initialised with enableEvents: true and an identified user.
  [ ] Flags read via getExperimentFlag (plain getValue records no exposure).

RESULT: READY
```

## Why this exists

I read the self-hosting docs and the SDK source, found that events default to Flagsmith Cloud and that a rejected key stops tracking, reproduced this against a local instance, then built the check.

![Doctor failing on Cloud events URL](docs/doctor-fail.png)

![Doctor passing on local instance](docs/doctor-pass.png)

## How it works

`doctor` resolves config in this order: CLI flags, `FLAGSMITH_*` environment variables (CI only), `.env` in the working directory, then `flight-check.json` (`apiUrl`, `eventsUrl`, `envKey`). `init` writes `.env` locally so the real key stays out of the printed output and version control.

The doctor checks the API URL, GET reachability, events URL, timestamp window and batch size, then posts one synthetic event in the SDK's shape. If the events URL fails its check, the probe is skipped: sending a client-side key to the wrong host would leak it and would not prove your self-hosted pipeline works.

`sim/simulate.mjs --dry-run` still exercises flag evaluation and tallies locally. It initialises the SDK with `enableEvents: false` and omits `eventProcessorConfig`, so `trackEvent` and `flushEvents` are never called and no events leave the process.

## Advanced: plan and guard

Uses the same events endpoint as the SDKs; event shape verified against the JS SDK 12.6.0 only. `doctor` only speaks HTTP to the events endpoint (`POST <eventsUrl>v1/events` with `X-Environment-Key`); it does not import an SDK, and it leaves Flagsmith's allocation and Bayesian results engine alone.

### Setup and configuration

Requires Node 20.12+ (the `.env` loader uses `process.loadEnvFile` when available, with a parser fallback); the Flagsmith SDK is pinned to 12.6.0 because event-pipeline behaviour is version-specific.

```bash
npx flight-check init    # prompts for URLs and key, writes .env, and offers to run doctor
npx flight-check         # no arguments needed after this
```

In non-interactive shells, `npx flight-check init --yes` writes `flight-check.json` placeholders instead. The environment key is never printed; only its first four characters appear as `ABCD…`.

```bash
npx flight-check --ci     # no colors, no prompts, exit 1 on any FAIL
npx flight-check --json   # machine-readable results
```

The example workflow in `examples/example-flight-check.yml` runs `npx flight-check --ci` with values from GitHub secrets; copy it into `.github/workflows/` to use it.

### Docker image (untested)

The Docker image has not been tested against a host Flagsmith instance. A container needs `host.docker.internal` to reach Flagsmith on the host.

bash:

```bash
docker build -t flight-check .
docker run --rm --add-host=host.docker.internal:host-gateway -v "$PWD:/work" flight-check --ci
```

PowerShell:

```powershell
docker build -t flight-check .
docker run --rm --add-host=host.docker.internal:host-gateway -v "${PWD}:/work" flight-check --ci
```

### doctor

Checks the API URL, that the API answers a GET within three seconds, the events URL (catches the "points at Cloud" trap), timestamp window and batch size, then sends a synthetic event in the SDK's shape. If the API cannot be reached, the probe is skipped. Failing checks print a fix hint and the last line is always `RESULT: READY`, `RESULT: NOT READY (1 problem)`, or `RESULT: NOT READY (N problems)`.

```bash
npx flight-check doctor --api-url http://localhost:8000/api/v1 \
  --events-url http://localhost:8000/api/ --env-key "$FLAGSMITH_ENV_KEY"
```

### plan

Rough frequentist sample-size and days-to-decision estimate; Flagsmith's results engine is Bayesian, so treat this as planning guidance only.

```bash
npx flight-check plan --baseline 0.05 --lift 0.2 --daily 400
```

### guard

Evaluates a per-arm bad-event rate, then reports healthy/unhealthy to Feature Health through the Webhook provider.

```bash
npx flight-check guard --exposures 500 --bad 40 --arm Variant_1 --min 100 \
  --feature checkout_button --webhook-url "$FLAGSMITH_HEALTH_WEBHOOK" \
  --environment Development
```

`--webhook-url` may come from `FLAGSMITH_HEALTH_WEBHOOK`. `guard --from-json <tally.json>` evaluates every arm in a simulator tally; `--error-arm <name>` picks the arm reported to Feature Health. The Admin API kill sequence (rollout to 0%, then pause) is implemented behind an interface in `src/guard.ts` but is **not** wired to the live API yet.

### simulator

`sim/simulate.mjs` uses the real Flagsmith JS client to enroll identities, record exposures, and send events.

```bash
node sim/simulate.mjs --env-key "$FLAGSMITH_ENV_KEY" --flag checkout_button \
  --users 300 --event purchase \
  --rates control=0.10,Variant_1=0.16 --errors Variant_1=0.40 --seed 42
```

Arm names in `--rates` and `--errors` are case-insensitive; unmatched keys produce a loud warning and the arms actually seen are printed after the run. `--errors` fires `checkout_error` events to demo a bad variant, `--seed` makes a run repeatable, and `--json <path>` writes a tally file for `guard --from-json`. `--dry-run` still calls `getExperimentFlag` and tallies locally, but initialises the SDK with `enableEvents: false` and no `eventProcessorConfig`, so no events are sent. `examples/bad-tally.sample.json` shows the tally shape, and `sim/mock-server.mjs` is a fake Flagsmith for offline testing.

### How Flagsmith is used

- **Self-hosted Docker:** follow the [official Docker guide](https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker):

  ```bash
  curl.exe -o docker-compose.yml https://raw.githubusercontent.com/Flagsmith/flagsmith/main/docker-compose.yml
  docker compose up
  ```

  The UI is at `http://localhost:8000`, the SDK API at `http://localhost:8000/api/v1/`, and the events URL at `http://localhost:8000/api/` (the SDK appends `v1/events`).
- **Experiments:** the `checkout_button` multivariate flag has `control` and `Variant_1` arms in a running experiment. Flagsmith allocates variants per identity; `getExperimentFlag` records an exposure only when the identity is enrolled and flags came from the server.
- **SDK events:** the sample app and simulator initialise with `enableEvents: true` and `eventProcessorConfig.eventsApiUrl`, identify the user, call `getExperimentFlag`, `trackEvent`, and `flushEvents`. Events POST to `<eventsApiUrl>v1/events` with the `X-Environment-Key` header and epoch-millisecond timestamps. `doctor` sends a synthetic event in exactly that shape.
- **Feature Health webhook:** configure the Webhook provider in Project Settings > Feature Health, then `guard` posts `{feature, status, environment, reason}` so the flag shows Healthy/Unhealthy in Flagsmith's Health tab. This is monitoring only; Release Pipelines can use Feature Health as a kill switch.

## Track 01 experiment

Hypothesis: `Variant_1` improves Purchase Conversion over `control` in "Checkout Button Final".

Metric: Purchase Conversion.

As of 28 Nov 2026 07:25 UTC, simulated traffic enrolled 600 users into a running experiment: 292 control and 308 Variant_1. The Flagsmith results page computed 8.6% vs 16.6%, +93.4% lift, 98% chance to be best, and a 95% credible interval of [6.0%, 180.8%]. The interval is wide because the sample is small. `simulate --dry-run` left the Warehouse total unchanged.

![Experiment result](docs/experiment-result.png)

![Warehouse total unchanged after dry run](docs/warehouse-dry-run.png)

## Development

```bash
npm ci          # the prepare script builds dist/
npm test        # tsc + node:test (CLI checks and simulator helpers)
```

`sim/` and `scripts/` are repo-only demo tools that need `git clone` + `npm ci` to run locally. On Windows you can also use `flight-check.bat`, which calls `dist/src/cli.js`. Never commit environment keys or webhook URLs; pass them via the config sources above at runtime. `.gitignore` excludes `flight-check.json`, `.env`, `brain*.md` and `*-tally.json`.

## Limitations

- The Feature Health webhook is not yet verified on a live instance.
- The Admin API kill sequence is not yet verified on a live instance.
- The Docker image run against a host Flagsmith instance is not yet verified.
- SDKs other than JS 12.6.0 are not yet verified.

## License

MIT
