import process from "node:process";
import { assertDistinctSponsoredAccounts, loadAccounts, loadConfig, printConfigContract } from "./config.ts";
import { createContext } from "./context.ts";
import { runConfigProbe } from "./probe.ts";
import { errorDetails, summarize, writeReports } from "./report.ts";
import { runRouterScenario } from "./router.ts";
import { runScenario } from "./scenario.ts";
import { runSponsoredScenario } from "./sponsored.ts";
import type { E2EProfile, E2EReport, ScenarioRecord } from "./types.ts";

const KNOWN_FLAGS = new Set(["--check-config", "--extended"]);
const args = new Set(process.argv.slice(2));
const profile: E2EProfile = args.has("--extended") ? "extended" : "launch";

// A mistyped flag must not silently run a reduced scenario set.
const unknownFlags = [...args].filter((arg) => !KNOWN_FLAGS.has(arg));
if (unknownFlags.length > 0) {
  console.error(`Unknown option(s): ${unknownFlags.join(", ")}. Known options: ${[...KNOWN_FLAGS].join(", ")}`);
  process.exit(1);
}

if (args.has("--check-config")) {
  printConfigContract();
  process.exit(0);
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      outcome: "failed",
      errorCode: errorDetails(error).code ?? "UNEXPECTED_ERROR",
    }),
  );
  process.exitCode = 1;
});

async function main(): Promise<void> {
  const config = loadConfig(profile);
  const accounts = loadAccounts(config);
  const report: E2EReport = {
    generatedAt: new Date().toISOString(),
    environment: "baseSepolia",
    profile,
    channelRef: config.channelRef,
    apiBaseUrl: config.apiBaseUrl,
    scenarios: [],
    summary: { failed: 0, passed: 0, skipped: 0 },
  };

  try {
    if (profile === "extended") assertDistinctSponsoredAccounts(accounts);
    const context = createContext(config, accounts, report);
    const capabilities = await runConfigProbe(context);
    report.channelId = capabilities.channelId;

    const skipped = (name: string, reason: string): ScenarioRecord => ({
      name,
      outcome: "skipped",
      elapsedMs: 0,
      steps: [
        {
          name: reason,
          phase: "config",
          status: "skipped",
          elapsedMs: 0,
          channel: capabilities.channelId,
          policyRevision: capabilities.policyRevision,
        },
      ],
    });

    // The default run proves the launch path: SELF attribution, sponsored funding.
    // ASSERTED and DELEGATED are opt-in, and the report says so when they do not run.
    if (profile === "extended") {
      await runScenario(context, "sponsored-asserted", (scenario) =>
        runSponsoredScenario(context, "asserted", scenario),
      );
      await runScenario(context, "sponsored-delegated", (scenario) =>
        runSponsoredScenario(context, "delegated", scenario),
      );
    } else {
      report.scenarios.push(
        skipped("sponsored-asserted", "requires the extended profile"),
        skipped("sponsored-delegated", "requires the extended profile"),
      );
    }
    await runScenario(context, "sponsored-self-api", (scenario) => runSponsoredScenario(context, "self", scenario));
    // The launch path again with a non-empty version-1 target-data
    // observation: proves the extended envelope end to end (quote, SELF
    // signature over the extended inputsHash, submission, finality).
    await runScenario(context, "sponsored-self-target-data", (scenario) =>
      runSponsoredScenario(context, "self", scenario, { targetData: true }),
    );

    if (config.skipRouter) {
      report.scenarios.push(skipped("router-funded", "requires the extended profile"));
    } else {
      await runScenario(context, "router-funded-attested", (scenario) => runRouterScenario(context, true, scenario));
      await runScenario(context, "router-funded-watcher", (scenario) => runRouterScenario(context, false, scenario));
    }
  } finally {
    summarize(report);
    await writeReports(config.reportDir, report);
  }

  if (report.summary.failed > 0) {
    process.exitCode = 1;
  }
}
