import { createFlagsmithInstance } from "@flagsmith/flagsmith/isomorphic";

async function main() {
  const envKey = process.env.FLAGSMITH_ENVIRONMENT_KEY;
  if (!envKey) throw new Error("Set FLAGSMITH_ENVIRONMENT_KEY to your client-side environment key.");
  const flagsmith = createFlagsmithInstance();
  await flagsmith.init({
    environmentID: envKey,
    api: "http://localhost:8000/api/v1/",
    enableEvents: true,
    eventProcessorConfig: {
      eventsApiUrl: "http://localhost:8000/api/",
    },
  });

  // Identify a test user
  await flagsmith.identify("demo_user_01");

  // Retrieve the experiment variation (records exposure)
  const variation = flagsmith.getExperimentFlag("checkout_button");

  console.log("Assigned experiment variation:", variation);

  // Record a purchase conversion
  flagsmith.trackEvent("purchase", {
    value: 99.5,
  });

  // Send queued events to the local Flagsmith server
  await flagsmith.flushEvents();

  console.log("Events sent.");
}

main().catch(console.error);