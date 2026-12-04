import type { HexAddress } from "@ethereum-tag-service/channel-api-types";
import { zeroAddress } from "viem";

export interface TxPlanSnapshot {
  requestId: string;
  quoteExpiresAt: string;
  planExpiresAt: string;
  quote: {
    protocolFeeWei: string;
    pluginFeeWei: string;
    totalFeeWei: string;
    tagCount: number;
    recordCount: number;
  };
  router: {
    address: string;
    usdc: string;
    weth: string;
    swapPath?: string;
    swapPathHash: string;
  };
  payerIntent: {
    payer: string;
    nonce: string;
  };
  usdcAuthorization: {
    validAfter: number;
    validBefore: number;
    nonce: string;
  };
}

export const UNKNOWN_GAS_SPONSOR = zeroAddress as HexAddress;

export function parseTxPlanSnapshot(value: unknown): TxPlanSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }

  const quote = parseQuoteSnapshot(value.quote);
  const router = parseRouterSnapshot(value.router);
  const payerIntent = parsePayerIntentSnapshot(value.payerIntent);
  const usdcAuthorization = parseUsdcAuthorizationSnapshot(value.usdcAuthorization);
  if (
    !isNonEmptyString(value.requestId) ||
    !isNonEmptyString(value.quoteExpiresAt) ||
    !isNonEmptyString(value.planExpiresAt) ||
    !quote ||
    !router ||
    !payerIntent ||
    !usdcAuthorization
  ) {
    return null;
  }

  return {
    requestId: value.requestId,
    quoteExpiresAt: value.quoteExpiresAt,
    planExpiresAt: value.planExpiresAt,
    quote,
    router,
    payerIntent,
    usdcAuthorization,
  };
}

export function findTxPlanSnapshot(
  events: ReadonlyArray<{ toState?: string | null; detailJson?: unknown }>,
): TxPlanSnapshot | null {
  for (const event of events) {
    if (event.toState !== "planned") {
      continue;
    }

    const snapshot = parseTxPlanSnapshot(event.detailJson);
    if (snapshot) {
      return snapshot;
    }
  }

  return null;
}

function parseQuoteSnapshot(value: unknown): TxPlanSnapshot["quote"] | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    !isNonEmptyString(value.protocolFeeWei) ||
    !isNonEmptyString(value.pluginFeeWei) ||
    !isNonEmptyString(value.totalFeeWei) ||
    !isNonNegativeInteger(value.tagCount) ||
    !isNonNegativeInteger(value.recordCount)
  ) {
    return null;
  }

  return {
    protocolFeeWei: value.protocolFeeWei,
    pluginFeeWei: value.pluginFeeWei,
    totalFeeWei: value.totalFeeWei,
    tagCount: value.tagCount,
    recordCount: value.recordCount,
  };
}

function parseRouterSnapshot(value: unknown): TxPlanSnapshot["router"] | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    !isNonEmptyString(value.address) ||
    !isNonEmptyString(value.usdc) ||
    !isNonEmptyString(value.weth) ||
    !isNonEmptyString(value.swapPathHash)
  ) {
    return null;
  }

  const swapPath = isNonEmptyString(value.swapPath) ? value.swapPath : undefined;

  return {
    address: value.address,
    usdc: value.usdc,
    weth: value.weth,
    ...(swapPath ? { swapPath } : {}),
    swapPathHash: value.swapPathHash,
  };
}

function parsePayerIntentSnapshot(value: unknown): TxPlanSnapshot["payerIntent"] | null {
  if (!isRecord(value)) {
    return null;
  }
  if (!isNonEmptyString(value.payer) || !isNonEmptyString(value.nonce)) {
    return null;
  }

  return {
    payer: value.payer,
    nonce: value.nonce,
  };
}

function parseUsdcAuthorizationSnapshot(value: unknown): TxPlanSnapshot["usdcAuthorization"] | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    !isNonNegativeInteger(value.validAfter) ||
    !isNonNegativeInteger(value.validBefore) ||
    !isNonEmptyString(value.nonce)
  ) {
    return null;
  }

  return {
    validAfter: value.validAfter,
    validBefore: value.validBefore,
    nonce: value.nonce,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
