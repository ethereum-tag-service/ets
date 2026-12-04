import type { FinalityStatus, OperationStatus } from "@ethereum-tag-service/channel-api-types";

export const terminalOperationStatuses = new Set<OperationStatus>(["completed", "reorged", "failed", "expired"]);

const operationTransitions: Record<OperationStatus, readonly OperationStatus[]> = {
  planned: ["external_submitted", "observed", "failed", "expired"],
  received: ["authorized", "failed", "expired"],
  authorized: ["submitted", "failed", "expired"],
  submitted: ["submission_unknown", "confirmed", "externally_completed", "failed", "expired"],
  submission_unknown: ["confirmed", "externally_completed", "failed", "expired"],
  external_submitted: ["observed", "confirmed", "reorged", "failed", "expired"],
  observed: ["confirmed", "reorged", "failed", "expired"],
  confirmed: ["finalized", "reorged", "failed", "expired"],
  finalized: ["completed"],
  completed: [],
  externally_completed: ["confirmed", "finalized", "completed", "reorged", "failed", "expired"],
  reorged: [],
  failed: [],
  expired: [],
};

export function isTerminalOperationStatus(status: OperationStatus): boolean {
  return terminalOperationStatuses.has(status);
}

export function canTransitionOperationStatus(from: OperationStatus, to: OperationStatus): boolean {
  if (from === to) {
    return true;
  }

  return operationTransitions[from].includes(to);
}

export function assertOperationTransition(from: OperationStatus, to: OperationStatus): void {
  if (canTransitionOperationStatus(from, to)) {
    return;
  }

  throw new Error(`Invalid Channel API operation transition: ${from} -> ${to}`);
}

export function deriveFinalityStatus(
  current: FinalityStatus,
  nextStatus: OperationStatus,
  explicit?: FinalityStatus,
): FinalityStatus {
  if (explicit) {
    return explicit;
  }

  switch (nextStatus) {
    case "confirmed":
      return current === "pending" ? "confirmed" : current;
    case "finalized":
    case "completed":
      return current === "reorged" ? current : "finalized";
    case "reorged":
      return "reorged";
    default:
      return current;
  }
}
