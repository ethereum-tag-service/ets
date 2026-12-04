import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChannelApiError } from "@ethereum-tag-service/channel-api-types";
import type { Hex } from "viem";
import { ChannelApiE2EHttpError } from "./http.ts";
import type { E2EReport, Phase, ScenarioRecord, StepRecord } from "./types.ts";

export async function recordStep<T>(
  scenario: ScenarioRecord,
  name: string,
  phase: Phase,
  run: () => Promise<Partial<StepRecord> & { result?: T }>,
): Promise<T> {
  const startedAt = Date.now();
  try {
    const output = await run();
    const { result, ...details } = output;
    scenario.steps.push({
      name,
      phase,
      status: "ok",
      elapsedMs: Date.now() - startedAt,
      ...details,
    });
    return result as T;
  } catch (error) {
    const details = errorDetails(error);
    scenario.steps.push({
      name,
      phase,
      status: "failed",
      elapsedMs: Date.now() - startedAt,
      errorCode: details.code,
      operationId: details.operationId,
      requestHash: details.requestHash,
      txHash: details.txHash,
    });
    throw error;
  }
}

export function errorDetails(error: unknown): {
  code?: string;
  operationId?: string;
  phase?: Phase;
  requestHash?: Hex;
  txHash?: Hex;
} {
  if (error instanceof ChannelApiE2EHttpError) {
    const body = error.body as Partial<ChannelApiError> | null;
    return {
      code: body?.code ?? `HTTP_${error.status}`,
      operationId: body?.operationId,
    };
  }
  return {
    code: error instanceof Error ? sanitizeErrorCode(error) : "UNKNOWN",
  };
}

export function logScenario(scenario: ScenarioRecord): void {
  const finalStep = scenario.steps.at(-1);
  console.log(
    JSON.stringify({
      scenario: scenario.name,
      outcome: scenario.outcome,
      elapsedMs: scenario.elapsedMs,
      operationId: finalStep?.operationId,
      requestHash: finalStep?.requestHash,
      txHash: finalStep?.txHash,
      finalityStatus: finalStep?.finalityStatus,
      errorCode: finalStep?.errorCode,
    }),
  );
}

export function summarize(report: E2EReport): void {
  report.summary = report.scenarios.reduce(
    (summary, scenario) => {
      summary[scenario.outcome] += 1;
      return summary;
    },
    { failed: 0, passed: 0, skipped: 0 },
  );
}

export async function writeReports(reportDir: string, report: E2EReport): Promise<void> {
  await mkdir(reportDir, { recursive: true });
  await writeFile(path.join(reportDir, "channel-api-e2e-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(path.join(reportDir, "channel-api-e2e-report.md"), renderMarkdown(report));
}

function sanitizeErrorCode(error: Error): string {
  return error.name && error.name !== "Error" ? error.name : "UNEXPECTED_ERROR";
}

function renderMarkdown(report: E2EReport): string {
  const lines = [
    "# Channel API Base Sepolia E2E Report",
    "",
    `Generated: ${report.generatedAt}`,
    `Profile: ${report.profile}`,
    `API: ${report.apiBaseUrl}`,
    `Channel: ${report.channelId ?? report.channelRef}`,
    "",
    `Summary: ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.skipped} skipped`,
    "",
  ];
  for (const scenario of report.scenarios) {
    lines.push(`## ${scenario.name}`, "", `Outcome: ${scenario.outcome}`, "");
    lines.push(
      "| phase | step | status | elapsedMs | policyRevision | attributionMode | sponsor | operationId | requestHash | txHash | finality | error |",
    );
    lines.push("| --- | --- | --- | ---: | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const step of scenario.steps) {
      lines.push(
        `| ${step.phase} | ${step.name} | ${step.status} | ${step.elapsedMs} | ${step.policyRevision ?? ""} | ${step.attributionMode ?? ""} | ${formatSponsor(step.sponsor)} | ${step.operationId ?? ""} | ${step.requestHash ?? ""} | ${step.txHash ?? ""} | ${step.finalityStatus ?? ""} | ${step.errorCode ?? ""} |`,
      );
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function formatSponsor(sponsor: StepRecord["sponsor"]): string {
  if (!sponsor) return "";
  return [
    sponsor.gasSponsor ? `gas=${sponsor.gasSponsor}` : "",
    sponsor.feeSponsor ? `fee=${sponsor.feeSponsor}` : "",
    sponsor.settlementPayer ? `settlement=${sponsor.settlementPayer}` : "",
    sponsor.effectiveSponsor ? `effective=${sponsor.effectiveSponsor}` : "",
  ]
    .filter(Boolean)
    .join("<br>");
}
