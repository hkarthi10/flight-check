# flight-check

Doctor + guard CLI for **self-hosted Flagsmith Experimentation**. Built for the Toggle Wars hackathon (Track 03, also entered in Track 01).

> Status: scaffold. Offline checks, planning math and guardrail logic are implemented and tested.
> Items marked `TODO(spike)` need the live Flagsmith API details confirmed before wiring.

## Why
Self-hosting Experimentation has silent failure modes: SDKs send events to Flagsmith Cloud by default, events with bad timestamps or oversized batches are rejected, and pausing an experiment keeps serving the variant. flight-check finds these before they cost you a week of missing data.

## Commands
```bash
npm install && npm run build
node dist/src/cli.js doctor --api-url http://localhost:8000/api/v1 --events-url http://localhost:8000/api/
node dist/src/cli.js plan --baseline 0.05 --lift 0.2 --daily 400
node dist/src/cli.js guard --exposures 500 --bad 40 --arm variant_b
npm test
```

## How Flagsmith is used
(Fill in after the spike: self-hosted instance via Docker Compose, `getExperimentFlag` / `trackEvent` in the sample app, Admin API for rollout + pause.)

## Remaining work
- [ ] doctor: reachability + synthetic exposure/conversion round trip (`TODO(spike)`)
- [ ] guard: implement `FlagsmithAdmin` against the real API, poll live arm stats
- [ ] sample app + traffic simulator + Track 01 hypothesis write-up
- [ ] demo video
