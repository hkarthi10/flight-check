# flight-check

Doctor + guard CLI for **self-hosted Flagsmith Experimentation**. Built for Toggle Wars (Track 03, with a Track 01 experiment demo).

## Problem

Self-hosted experiments fail silently:

- SDKs send events to Flagsmith Cloud unless the events URL is changed, so your local experiment gets no data.
- Events with out-of-range timestamps or oversized batches are rejected; failed uploads are retried and then dropped.
- Pausing an experiment keeps serving the variant unless its rollout is zeroed first.
- There is no built-in per-arm guardrail that flags a bad variant in Flagsmith's own Feature Health view.

`flight-check` validates the event pipeline, estimates sample size, reports guardrail health, and drives simulated traffic. It complements Flagsmith's own allocation and Bayesian results engine; it does not reimplement them.

## Install

Requires Node 22+ and npm. The Flagsmith SDK is pinned to the exact installed version, `@flagsmith/flagsmith` 12.6.0, because its event pipeline behaviour is version-specific.

```bash
npm ci                 # the prepare script builds dist/
npx . doctor           # run this checkout
```

Once published, `npx flight-check` runs the same CLI directly. On Windows you can also use `flight-check.bat`, which calls `dist/src/cli.js`.

Never commit environment keys or webhook URLs; pass them via environment variables (`FLAGSMITH_ENV_KEY`, `FLAGSMITH_HEALTH_WEBHOOK`) or CLI flags at runtime.

## Commands

### doctor

Checks the events URL (catches the "points at Cloud" trap), timestamp window and batch size, then optionally sends a synthetic event to the same endpoint the SDK uses.

```bash
flight-check doctor --api-url http://localhost:8000/api/v1 \
  --events-url http://localhost:8000/api/ --env-key "$FLAGSMITH_ENV_KEY"
```

`--env-key` may come from `FLAGSMITH_ENV_KEY`; `--api-url` from `FLAGSMITH_API_URL`; `--events-url` from `FLAGSMITH_EVENTS_URL`.

### plan

Rough frequentist sample-size and days-to-decision estimate. Flagsmith's results engine is Bayesian, so treat this as planning guidance only.

```bash
flight-check plan --baseline 0.05 --lift 0.2 --daily 400
```

### guard

Evaluates a per-arm bad-event rate, then reports healthy/unhealthy to Feature Health through the Webhook provider.

```bash
flight-check guard --exposures 500 --bad 40 --arm variant_b --min 100 \
  --feature checkout_button --webhook-url "$FLAGSMITH_HEALTH_WEBHOOK" \
  --environment Development
```

`--webhook-url` may come from `FLAGSMITH_HEALTH_WEBHOOK`. `guard --from-json <tally.json>` evaluates every arm in a simulator tally; `--error-arm <name>` picks the arm reported to Feature Health. The Admin API kill sequence (rollout to 0%, then pause) is implemented behind an interface in `src/guard.ts` but is **not** wired to the live API yet.

### simulator

`sim/simulate.mjs` uses the real Flagsmith JS client to enroll identities, record exposures, and send events.

```bash
node sim/simulate.mjs --env-key "$FLAGSMITH_ENV_KEY" --flag checkout_button \
  --users 300 --event purchase \
  --rates control=0.10,variant_b=0.16 --errors variant_b=0.40 --seed 42
```

Arm names in `--rates` and `--errors` are case-insensitive; unmatched keys produce a loud warning and the arms actually seen are printed after the run. `--errors` fires `checkout_error` events to demo a bad variant, `--seed` makes a run repeatable, and `--json <path>` writes a tally file for `guard --from-json`. `sim/mock-server.mjs` is a fake Flagsmith for offline testing.

## How Flagsmith is used

- **Self-hosted Docker:** `flagsmith-local/docker-compose.yml` runs the API, Postgres and task processor with `EXPERIMENTATION_ENABLED=true`. The UI is at `http://localhost:8000`, the SDK API at `http://localhost:8000/api/v1/`, and the events URL at `http://localhost:8000/api/` (the SDK appends `v1/events`).
- **Experiments:** the `checkout_button` multivariate flag has `control` and `variant_b` arms in a running experiment. Flagsmith allocates variants per identity; `getExperimentFlag` records an exposure only when the identity is enrolled and flags came from the server.
- **SDK events:** the sample app and simulator initialise with `enableEvents: true` and `eventProcessorConfig.eventsApiUrl`, identify the user, call `getExperimentFlag`, `trackEvent`, and `flushEvents`. Events POST to `<eventsApiUrl>v1/events` with the `X-Environment-Key` header and epoch-millisecond timestamps. `doctor` sends a synthetic event in exactly that shape.
- **Feature Health webhook:** configure the Webhook provider in Project Settings > Feature Health, then `guard` posts `{feature, status, environment, reason}` so the flag shows Healthy/Unhealthy in Flagsmith's Health tab. This is monitoring only; Release Pipelines can use Feature Health as a kill switch.

## Development

```bash
npm test        # tsc + node:test (CLI checks and simulator helpers)
```

## Limitations

- `guard` currently reads a tally file written by the simulator; it does not yet read live results from Flagsmith or end experiments (the Admin API kill sequence remains interface-only).

## License

MIT
