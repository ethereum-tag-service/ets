/**
 * Tagging-record cells: the Type cell with REMOVE (PLAIN-HTML.md M8) and
 * Cost (M9).
 */

import { formatWeiEth, sumWei } from "@/lib/formatters";
import { bdi, enumValue, escapeHtml } from "./html";
import { txLink } from "./links";

/**
 * A record as one line of text: its tags' display texts joined by `, `
 * (`none` for an empty set, as in M8), then ` on ` and the target URI: the
 * Atom entry title (§8.4).
 */
export function recordLine(record: {
  tags: readonly { displayVersion: string }[];
  target: { targetURI: string };
}): string {
  const tagText = record.tags.length ? record.tags.map((t) => t.displayVersion).join(", ") : "none";
  return `${tagText} on ${record.target.targetURI}`;
}

/** An operation as the declared record queries select it (§8.6). */
export interface PlainOperation {
  id: string;
  action: string;
  blockNumber: string;
  transactionHash: string;
}

export interface RecordOperations {
  lastOperationId?: string | null;
  operations: readonly PlainOperation[];
}

export type LatestOperation = { kind: "found"; operation: PlainOperation } | { kind: "ambiguous" } | { kind: "none" };

/**
 * M8 latest operation: the operation whose id equals `lastOperationId`;
 * when that is null or not in the window, the newest by `blockNumber`.
 * Two or more operations in that newest block are not ordered by the
 * index, so the result is `ambiguous` rather than a guess.
 */
export function latestOperation(record: RecordOperations): LatestOperation {
  const last = record.lastOperationId?.toLowerCase();
  const byId = last ? record.operations.find((op) => op.id.toLowerCase() === last) : undefined;
  if (byId) return { kind: "found", operation: byId };
  if (record.operations.length === 0) return { kind: "none" };
  const blocks = record.operations.map((op) => blockOf(op.blockNumber));
  // An unreadable block cannot be ordered, so the fallback does not guess.
  if (blocks.some((b) => b === null)) return { kind: "ambiguous" };
  const newest = (blocks as bigint[]).reduce((max, b) => (b > max ? b : max));
  const inNewest = record.operations.filter((_, i) => blocks[i] === newest);
  return inNewest.length === 1 ? { kind: "found", operation: inNewest[0] } : { kind: "ambiguous" };
}

const DECIMAL_BLOCK = /^\d+$/;

/** An operation's `blockNumber` as a bigint; null when it is not a decimal integer (`BigInt("")` would read as block 0). */
function blockOf(blockNumber: string): bigint | null {
  return DECIMAL_BLOCK.test(blockNumber) ? BigInt(blockNumber) : null;
}

export const OPERATION_ORDER_NOT_INDEXED = "Operation order within one block is not indexed.";

export interface OperationHistory<Op extends PlainOperation> {
  /** Latest first: the M8 latest operation, then the rest by `blockNumber` descending. */
  operations: Op[];
  /** True when two or more of the rest share a block, whose order the index does not hold. */
  orderNotIndexed: boolean;
}

/**
 * A record's full operation history in M8 order. Within one block the rest
 * keep the subgraph's order, which is not chain order (§12), so a shared
 * block sets `orderNotIndexed`.
 */
export function operationHistory<Op extends PlainOperation>(record: {
  lastOperationId?: string | null;
  operations: readonly Op[];
}): OperationHistory<Op> {
  const latest = latestOperation(record);
  const latestId = latest.kind === "found" ? latest.operation.id : null;
  // An unreadable block sorts after every readable one, and its order is not indexed.
  const rest = record.operations
    .filter((op) => op.id !== latestId)
    .sort((a, b) => {
      const x = blockOf(a.blockNumber);
      const y = blockOf(b.blockNumber);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return x === y ? 0 : x > y ? -1 : 1;
    });
  const head = record.operations.filter((op) => op.id === latestId);
  const blocks = new Set(rest.map((op) => op.blockNumber));
  const unreadable = rest.some((op) => blockOf(op.blockNumber) === null);
  return { operations: [...head, ...rest], orderNotIndexed: unreadable || blocks.size < rest.length };
}

/**
 * M8 Type cell: `recordType`; when the latest operation is REMOVE, the
 * operation and its tx. No `<del>`: the record persists.
 */
export function typeCell(record: RecordOperations & { recordType: string }): string {
  const latest = latestOperation(record);
  const type = bdi(record.recordType);
  if (latest.kind === "ambiguous") return `<td>${type}<br><small>${OPERATION_ORDER_NOT_INDEXED}</small></td>`;
  if (latest.kind === "found" && latest.operation.action === "REMOVE") {
    return `<td>${type}<br>${enumValue("REMOVE")} in tx ${txLink(latest.operation.transactionHash)}</td>`;
  }
  return `<td>${type}</td>`;
}

/**
 * M9: a derived cost, the decimal-wei sum of its inputs in `<data value>`
 * and `formatWeiEth` as text. Any null input, or one that is not a decimal
 * integer, is unknown: `—`, no `<data>`.
 */
export function costValue(...amounts: (string | null | undefined)[]): string {
  const wei = sumWei(...amounts);
  if (wei === null) return "—";
  return `<data value="${wei}">${escapeHtml(formatWeiEth(...amounts))}</data>`;
}

/** M9 list cost of a tagging record: `gasCostWei + totalFeeWei` (explorer SPEC "Fees and cost"). */
export function recordCost(record: { gasCostWei: string | null; totalFeeWei: string | null }): string {
  return costValue(record.gasCostWei, record.totalFeeWei);
}

const ETH_DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/**
 * A `BigDecimal` ETH amount (for example `channelEarningsEth`) as decimal
 * wei: exact to 18 decimals, digits beyond the 18th dropped. Null when the
 * value is null or not a plain non-negative decimal.
 */
export function ethDecimalToWei(eth: string | null | undefined): string | null {
  const m = eth == null ? null : ETH_DECIMAL.exec(eth.trim());
  if (!m) return null;
  return String(BigInt(m[1]) * 10n ** 18n + BigInt((m[2] ?? "").slice(0, 18).padEnd(18, "0")));
}

/** M9 pattern for a `BigDecimal` ETH field: `<data value="<wei>">… ETH</data>`; `—` when unreadable. */
export function ethAmountValue(eth: string | null | undefined): string {
  return costValue(ethDecimalToWei(eth));
}
