import { log } from "@graphprotocol/graph-ts";

/**
 * Log a critical error message.
 *
 * IMPORTANT: This function uses log.error() instead of log.critical()
 * because log.critical() halts subgraph indexing. On testnets with pruned
 * state, eth_calls can revert even with valid fallback handling, which
 * would incorrectly stop indexing.
 *
 * Use this for errors that should be investigated but shouldn't halt indexing
 * when the handler has valid fallback behavior.
 */
export function logCritical(message: string, parameters: string[] = [] as string[]): void {
  log.error(`[CRITICAL] ${message}`, parameters);
}
