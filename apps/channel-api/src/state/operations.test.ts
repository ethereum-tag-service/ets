import assert from "node:assert/strict";
import test from "node:test";
import type { OperationStatus } from "@ethereum-tag-service/channel-api-types";
import {
  assertOperationTransition,
  canTransitionOperationStatus,
  deriveFinalityStatus,
  isTerminalOperationStatus,
  terminalOperationStatuses,
} from "./operations.js";

test("router happy path: planned -> external_submitted -> observed -> confirmed -> finalized -> completed", () => {
  assert.equal(canTransitionOperationStatus("planned", "external_submitted"), true);
  assert.equal(canTransitionOperationStatus("external_submitted", "observed"), true);
  assert.equal(canTransitionOperationStatus("observed", "confirmed"), true);
  assert.equal(canTransitionOperationStatus("confirmed", "finalized"), true);
  assert.equal(canTransitionOperationStatus("finalized", "completed"), true);
});

test("sponsored happy path: received -> authorized -> submitted -> confirmed -> finalized -> completed", () => {
  assert.equal(canTransitionOperationStatus("received", "authorized"), true);
  assert.equal(canTransitionOperationStatus("authorized", "submitted"), true);
  assert.equal(canTransitionOperationStatus("submitted", "confirmed"), true);
  assert.equal(canTransitionOperationStatus("confirmed", "finalized"), true);
  assert.equal(canTransitionOperationStatus("finalized", "completed"), true);
});

test("submitted -> submission_unknown -> confirmed recovery path", () => {
  assert.equal(canTransitionOperationStatus("submitted", "submission_unknown"), true);
  assert.equal(canTransitionOperationStatus("submission_unknown", "confirmed"), true);
  assert.equal(canTransitionOperationStatus("submission_unknown", "externally_completed"), true);
});

test("externally_completed has 6 successors per the SPEC's router branch", () => {
  for (const target of [
    "confirmed",
    "finalized",
    "completed",
    "reorged",
    "failed",
    "expired",
  ] satisfies OperationStatus[]) {
    assert.equal(
      canTransitionOperationStatus("externally_completed", target),
      true,
      `externally_completed -> ${target}`,
    );
  }
});

test("rejects every transition out of a terminal status", () => {
  const nonSelfTargets: OperationStatus[] = [
    "planned",
    "received",
    "authorized",
    "submitted",
    "submission_unknown",
    "external_submitted",
    "observed",
    "confirmed",
    "finalized",
    "externally_completed",
  ];
  for (const terminal of terminalOperationStatuses) {
    for (const target of nonSelfTargets) {
      assert.equal(
        canTransitionOperationStatus(terminal, target),
        false,
        `terminal ${terminal} should not transition to ${target}`,
      );
      assert.throws(
        () => assertOperationTransition(terminal, target),
        new RegExp(`Invalid Channel API operation transition: ${terminal} -> ${target}`),
        `assertOperationTransition(${terminal}, ${target}) should throw`,
      );
    }
  }
});

test("isTerminalOperationStatus identifies all terminal states", () => {
  assert.equal(isTerminalOperationStatus("completed"), true);
  assert.equal(isTerminalOperationStatus("reorged"), true);
  assert.equal(isTerminalOperationStatus("failed"), true);
  assert.equal(isTerminalOperationStatus("expired"), true);
  assert.equal(isTerminalOperationStatus("planned"), false);
  assert.equal(isTerminalOperationStatus("submitted"), false);
  assert.equal(isTerminalOperationStatus("finalized"), false);
});

test("rejects invalid transitions across the matrix", () => {
  assert.equal(canTransitionOperationStatus("planned", "confirmed"), false);
  assert.equal(canTransitionOperationStatus("planned", "submitted"), false);
  assert.equal(canTransitionOperationStatus("received", "submitted"), false);
  assert.equal(canTransitionOperationStatus("authorized", "confirmed"), false);
  assert.equal(canTransitionOperationStatus("submitted", "finalized"), false);
  assert.equal(canTransitionOperationStatus("confirmed", "completed"), false);
  assert.equal(canTransitionOperationStatus("observed", "submitted"), false);

  assert.throws(
    () => assertOperationTransition("planned", "confirmed"),
    /Invalid Channel API operation transition: planned -> confirmed/,
  );
});

test("deriveFinalityStatus: explicit override always wins", () => {
  assert.equal(deriveFinalityStatus("pending", "confirmed", "reorged"), "reorged");
  assert.equal(deriveFinalityStatus("confirmed", "finalized", "pending"), "pending");
  assert.equal(deriveFinalityStatus("reorged", "completed", "finalized"), "finalized");
});

test("deriveFinalityStatus: confirmed step from pending advances; from already-confirmed preserves", () => {
  assert.equal(deriveFinalityStatus("pending", "confirmed"), "confirmed");
  assert.equal(deriveFinalityStatus("confirmed", "confirmed"), "confirmed");
  assert.equal(deriveFinalityStatus("finalized", "confirmed"), "finalized");
  assert.equal(deriveFinalityStatus("reorged", "confirmed"), "reorged");
});

test("deriveFinalityStatus: reorged is sticky through finalized/completed", () => {
  assert.equal(deriveFinalityStatus("reorged", "finalized"), "reorged");
  assert.equal(deriveFinalityStatus("reorged", "completed"), "reorged");
  // Without reorged, finalized/completed steps advance to finalized
  assert.equal(deriveFinalityStatus("pending", "finalized"), "finalized");
  assert.equal(deriveFinalityStatus("confirmed", "completed"), "finalized");
});

test("deriveFinalityStatus: reorged step always lands on reorged", () => {
  assert.equal(deriveFinalityStatus("pending", "reorged"), "reorged");
  assert.equal(deriveFinalityStatus("confirmed", "reorged"), "reorged");
  assert.equal(deriveFinalityStatus("finalized", "reorged"), "reorged");
});

test("deriveFinalityStatus: failed/expired transitions preserve finality (audit)", () => {
  assert.equal(deriveFinalityStatus("confirmed", "failed"), "confirmed");
  assert.equal(deriveFinalityStatus("pending", "expired"), "pending");
  assert.equal(deriveFinalityStatus("finalized", "failed"), "finalized");
  assert.equal(deriveFinalityStatus("reorged", "expired"), "reorged");
});
