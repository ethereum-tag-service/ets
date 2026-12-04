import type { AttributionMode, OperationResponse } from "@ethereum-tag-service/channel-api-types";
import type { E2EContext } from "./context.ts";
import { apiGet } from "./http.ts";
import { detailsFromOperation } from "./payloads.ts";
import { errorDetails, logScenario } from "./report.ts";
import type { ScenarioRecord } from "./types.ts";
import { sleep } from "./utils.ts";

export async function runScenario(
  context: E2EContext,
  name: string,
  run: (scenario: ScenarioRecord) => Promise<void>,
): Promise<void> {
  const scenario: ScenarioRecord = { elapsedMs: 0, name, outcome: "passed", steps: [] };
  const startedAt = Date.now();
  context.report.scenarios.push(scenario);
  try {
    await run(scenario);
  } catch (error) {
    scenario.outcome = "failed";
    const details = errorDetails(error);
    if (!scenario.steps.some((step) => step.status === "failed")) {
      scenario.steps.push({
        name: "unexpected failure",
        phase: details.phase ?? "submission",
        status: "failed",
        elapsedMs: 0,
        errorCode: details.code,
      });
    }
  } finally {
    scenario.elapsedMs = Date.now() - startedAt;
    logScenario(scenario);
  }
}

export async function waitForOperationFinality(
  context: E2EContext,
  scenario: ScenarioRecord,
  operationId: string,
  attributionMode: AttributionMode,
): Promise<void> {
  const startedAt = Date.now();
  let lastOperation: OperationResponse | undefined;
  while (Date.now() - startedAt < context.config.finalityTimeoutMs) {
    lastOperation = await apiGet<OperationResponse>(context.config, `/operations/${operationId}`);
    if (lastOperation.finality?.status === "finalized" || lastOperation.status === "completed") {
      scenario.steps.push({
        ...detailsFromOperation(lastOperation),
        attributionMode,
        elapsedMs: Date.now() - startedAt,
        name: "operation finalized",
        phase: "confirmation",
        status: "ok",
      });
      if (lastOperation.index) {
        scenario.steps.push({
          ...detailsFromOperation(lastOperation),
          attributionMode,
          elapsedMs: 0,
          name: `index ${lastOperation.index.status}`,
          phase: "indexing",
          status: "ok",
        });
      }
      return;
    }
    await sleep(context.config.pollMs);
  }

  scenario.steps.push({
    ...(lastOperation ? detailsFromOperation(lastOperation) : { operationId }),
    attributionMode,
    elapsedMs: Date.now() - startedAt,
    errorCode: "FINALITY_TIMEOUT",
    name: "operation finalized",
    phase: "confirmation",
    status: "failed",
  });
  throw new Error(`Operation ${operationId} did not finalize before timeout.`);
}
