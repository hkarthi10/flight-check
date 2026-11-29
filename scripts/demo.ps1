$ErrorActionPreference = "Stop"

Set-Location (Split-Path -Parent $PSScriptRoot)

npm run build

if (-not $env:FLAGSMITH_ENV_KEY) {
  throw "Demo cannot start: FLAGSMITH_ENV_KEY is not set. Set it to the client-side environment key, then rerun scripts/demo.ps1."
}
if (-not $env:FLAGSMITH_HEALTH_WEBHOOK) {
  throw "Demo cannot start: FLAGSMITH_HEALTH_WEBHOOK is not set. Set it to the Feature Health webhook URL, then rerun scripts/demo.ps1."
}

$api = "http://localhost:8000/api/v1"
$events = "http://localhost:8000/api/"
$wrongEvents = "https://events.api.flagsmith.com/"

function Pause-Step {
  [void](Read-Host -Prompt "Press Enter to continue")
}

function Confirm-RealRun {
  $answer = Read-Host -Prompt "This sends real events. Continue? (y/N)"
  if ($answer -notmatch "^[yY]$") {
    throw "Aborted before sending real events. Rerun and answer y at the confirmation prompt to send them."
  }
}

Write-Host "`n(a) doctor with a WRONG events URL (expect FAIL)" -ForegroundColor Yellow
node dist/src/cli.js doctor --api-url $api --events-url $wrongEvents
Pause-Step

Write-Host "`n(b) doctor with the right events URL" -ForegroundColor Yellow
node dist/src/cli.js doctor --api-url $api --events-url $events --env-key $env:FLAGSMITH_ENV_KEY
Pause-Step

Write-Host "`n(c) sample size plan" -ForegroundColor Yellow
node dist/src/cli.js plan --baseline 0.10 --lift 0.8 --daily 400
Pause-Step

Write-Host "`n(d) simulate clean traffic and write demo-tally.json" -ForegroundColor Yellow
Confirm-RealRun
node sim/simulate.mjs --env-key $env:FLAGSMITH_ENV_KEY --flag checkout_button --users 600 --event purchase --api $api --events-url $events --rates control=0.10,Variant_1=0.18 --seed 42 --json demo-tally.json
Pause-Step

Write-Host "`n(e) simulate a bad Variant_1 and write bad-tally.json" -ForegroundColor Yellow
node sim/simulate.mjs --env-key $env:FLAGSMITH_ENV_KEY --flag checkout_button --users 600 --event purchase --api $api --events-url $events --rates control=0.10,Variant_1=0.18 --errors Variant_1=0.20 --seed 42 --json bad-tally.json --dry-run
Pause-Step

Write-Host "`n(f) guard from bad-tally.json and report to Feature Health" -ForegroundColor Yellow
node dist/src/cli.js guard --from-json bad-tally.json --feature checkout_button --webhook-url $env:FLAGSMITH_HEALTH_WEBHOOK
