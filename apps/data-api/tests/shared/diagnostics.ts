import { ethereum, log, store } from "@graphprotocol/graph-ts";
import { logEntity, logStore } from "matchstick-as/assembly/index";

export function buildEventId(event: ethereum.Event): string {
  return `${event.transaction.hash.toHexString()}-${event.logIndex.toString()}`;
}

export function logEventContext(event: ethereum.Event, label: string = "event"): void {
  log.info("[test:{0}] tx={1} logIndex={2} block={3} address={4}", [
    label,
    event.transaction.hash.toHexString(),
    event.logIndex.toString(),
    event.block.number.toString(),
    event.address.toHexString(),
  ]);
}

export function logEntitySnapshot(entityType: string, id: string, showRelated: bool = false): void {
  logEntity(entityType, id, showRelated);
}

export function logStoreSnapshot(): void {
  logStore();
}

export function logReproCommand(command: string = "pnpm --filter @ethereum-tag-service/data-api test:matchstick"): void {
  log.info("[test] Repro command: {}", [command]);
}

export function assertWithDiagnostics(
  condition: bool,
  label: string,
  event: ethereum.Event | null = null,
  detail: string = "",
  entityType: string | null = null,
  entityId: string | null = null,
): void {
  if (condition) {
    return;
  }

  log.error("[test] Assertion failed: {} {}", [label, detail]);

  if (event) {
    logEventContext(event, label);
  }

  if (entityType && entityId) {
    logEntitySnapshot(entityType, entityId, true);
  }

  logStoreSnapshot();
  logReproCommand();

  throw new Error(`${label}: ${detail}`);
}

export function assertEntityExists(entityType: string, id: string, context: string = ""): void {
  const entity = store.get(entityType, id);
  if (entity === null) {
    log.error("[test] Missing entity {}:{} {}", [entityType, id, context]);
    logStore();
    throw new Error(`Missing entity ${entityType}:${id}`);
  }
}
