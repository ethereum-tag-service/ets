export type LiveProvenanceTier = "self-only" | "consent-required" | "any";
export type LiveAttributionMode = "asserted" | "delegated" | "self" | "implicit-self";
export type ChannelCapabilitiesUnavailableReason = "channel-api-not-found" | "no-policy" | "live-state-unavailable";

export interface ChannelCapabilitiesIdentity {
  channelId: string;
  channelName: string;
}

export interface ChannelPolicySnapshot {
  apiEnabled: boolean;
  policyRevision: string;
  fundingModes: {
    router: {
      enabled: boolean;
      routerAddress: string;
      activeSubmitterCount: number;
      usdc: string;
      chainId: number;
    };
    sponsored: {
      enabled: boolean;
      authorizedSignerCount: number;
    };
  };
  attribution: {
    accepted: LiveAttributionMode[];
    provenanceTier: LiveProvenanceTier;
  };
  limits: {
    maxRecordsPerRequest: number;
    maxTagsPerRecord: number;
    maxTagsPerRequest: number;
  };
  risk: {
    maxFeePerRequestWei: string;
    spendCapPerWindowWei: string;
    windowSec: number;
  };
  finality: {
    confirmationDepth: number;
  };
  onchain: {
    policyPlugin: string;
    pluginVersion: string;
  };
}

export interface ChannelLiveState {
  channelEthBalanceWei: string;
  spentInWindowWei: string;
  readBlockNumber: number;
}

export interface ChannelCapabilitiesAvailableData {
  identity: ChannelCapabilitiesIdentity;
  policySnapshot: ChannelPolicySnapshot;
  liveState: ChannelLiveState;
  liveStateUnavailable: false;
}

export interface ChannelCapabilitiesUnavailableData {
  identity: ChannelCapabilitiesIdentity;
  policySnapshot: null;
  liveState: null;
  liveStateUnavailable: true;
  unavailableReason: ChannelCapabilitiesUnavailableReason;
}

export type ChannelCapabilitiesData = ChannelCapabilitiesAvailableData | ChannelCapabilitiesUnavailableData;

export type ChannelBalanceSeverity = "healthy" | "warning" | "alert" | "unavailable";

export interface ChannelBalanceHealth {
  severity: ChannelBalanceSeverity;
  warnThresholdWei: bigint;
  alertThresholdWei: bigint;
  balanceWei: bigint;
}

type ObjectRecord = Record<string, unknown>;

const ATTRIBUTION_MODES: readonly LiveAttributionMode[] = ["asserted", "delegated", "self", "implicit-self"];
const PROVENANCE_TIERS: readonly LiveProvenanceTier[] = ["self-only", "consent-required", "any"];
const RESPONSE_BODY_LOG_LIMIT = 500;

export interface ChannelCapabilitiesDiagnostics {
  failedFields: string[];
  logValidationFailures?: boolean;
}

function asRecord(value: unknown): ObjectRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as ObjectRecord) : null;
}

function stringField(record: ObjectRecord, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function booleanField(record: ObjectRecord, key: string): boolean | null {
  const value = record[key];
  return typeof value === "boolean" ? value : null;
}

function numberField(record: ObjectRecord, key: string): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function enumArrayField<T extends string>(record: ObjectRecord, key: string, allowed: readonly T[]): T[] | null {
  const value = record[key];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !allowed.includes(item as T))) {
    return null;
  }
  return value as T[];
}

function enumField<T extends string>(record: ObjectRecord, key: string, allowed: readonly T[]): T | null {
  const value = record[key];
  return typeof value === "string" && allowed.includes(value as T) ? (value as T) : null;
}

function readIdentity(record: ObjectRecord): ChannelCapabilitiesIdentity | null {
  const channelId = stringField(record, "channelId");
  const channelName = stringField(record, "channelName");
  return channelId && channelName ? { channelId, channelName } : null;
}

function failPolicySnapshot(
  failedFields: string[],
  diagnostics: ChannelCapabilitiesDiagnostics | undefined,
): ChannelPolicySnapshot | null {
  if (diagnostics) {
    diagnostics.failedFields = failedFields;
  }

  if (diagnostics?.logValidationFailures) {
    console.warn("[channelApi] readPolicySnapshot failed:", { failedFields });
  }

  return null;
}

function readPolicySnapshot(
  value: unknown,
  diagnostics?: ChannelCapabilitiesDiagnostics,
): ChannelPolicySnapshot | null {
  const policy = asRecord(value);
  const fundingModes = asRecord(policy?.fundingModes);
  const router = asRecord(fundingModes?.router);
  const sponsored = asRecord(fundingModes?.sponsored);
  const attribution = asRecord(policy?.attribution);
  const limits = asRecord(policy?.limits);
  const risk = asRecord(policy?.risk);
  const finality = asRecord(policy?.finality);
  const onchain = asRecord(policy?.onchain);

  const failedStructureFields: string[] = [];
  if (!policy) failedStructureFields.push("policySnapshot");
  if (!fundingModes) failedStructureFields.push("fundingModes");
  if (!router) failedStructureFields.push("fundingModes.router");
  if (!sponsored) failedStructureFields.push("fundingModes.sponsored");
  if (!attribution) failedStructureFields.push("attribution");
  if (!limits) failedStructureFields.push("limits");
  if (!risk) failedStructureFields.push("risk");
  if (!finality) failedStructureFields.push("finality");
  if (!onchain) failedStructureFields.push("onchain");

  if (!policy || !router || !sponsored || !attribution || !limits || !risk || !finality || !onchain) {
    return failPolicySnapshot(failedStructureFields, diagnostics);
  }

  const apiEnabled = booleanField(policy, "apiEnabled");
  const policyRevision = stringField(policy, "policyRevision");
  const routerEnabled = booleanField(router, "enabled");
  const routerAddress = stringField(router, "routerAddress");
  const activeSubmitterCount = numberField(router, "activeSubmitterCount");
  const usdc = stringField(router, "usdc");
  const chainId = numberField(router, "chainId");
  const sponsoredEnabled = booleanField(sponsored, "enabled");
  const authorizedSignerCount = numberField(sponsored, "authorizedSignerCount");
  const accepted = enumArrayField(attribution, "accepted", ATTRIBUTION_MODES);
  const provenanceTier = enumField(attribution, "provenanceTier", PROVENANCE_TIERS);
  const maxRecordsPerRequest = numberField(limits, "maxRecordsPerRequest");
  const maxTagsPerRecord = numberField(limits, "maxTagsPerRecord");
  const maxTagsPerRequest = numberField(limits, "maxTagsPerRequest");
  const maxFeePerRequestWei = stringField(risk, "maxFeePerRequestWei");
  const spendCapPerWindowWei = stringField(risk, "spendCapPerWindowWei");
  const windowSec = numberField(risk, "windowSec");
  const confirmationDepth = numberField(finality, "confirmationDepth");
  const policyPlugin = stringField(onchain, "policyPlugin");
  const pluginVersion = stringField(onchain, "pluginVersion");

  const failedFields: string[] = [];
  if (apiEnabled === null) failedFields.push("apiEnabled");
  if (!policyRevision) failedFields.push("policyRevision");
  if (routerEnabled === null) failedFields.push("fundingModes.router.enabled");
  if (!routerAddress) failedFields.push("fundingModes.router.routerAddress");
  if (activeSubmitterCount === null) failedFields.push("fundingModes.router.activeSubmitterCount");
  if (!usdc) failedFields.push("fundingModes.router.usdc");
  if (chainId === null) failedFields.push("fundingModes.router.chainId");
  if (sponsoredEnabled === null) failedFields.push("fundingModes.sponsored.enabled");
  if (authorizedSignerCount === null) failedFields.push("fundingModes.sponsored.authorizedSignerCount");
  if (!accepted) failedFields.push("attribution.accepted");
  if (!provenanceTier) failedFields.push("attribution.provenanceTier");
  if (maxRecordsPerRequest === null) failedFields.push("limits.maxRecordsPerRequest");
  if (maxTagsPerRecord === null) failedFields.push("limits.maxTagsPerRecord");
  if (maxTagsPerRequest === null) failedFields.push("limits.maxTagsPerRequest");
  if (!maxFeePerRequestWei) failedFields.push("risk.maxFeePerRequestWei");
  if (!spendCapPerWindowWei) failedFields.push("risk.spendCapPerWindowWei");
  if (windowSec === null) failedFields.push("risk.windowSec");
  if (confirmationDepth === null) failedFields.push("finality.confirmationDepth");
  if (!policyPlugin) failedFields.push("onchain.policyPlugin");
  if (!pluginVersion) failedFields.push("onchain.pluginVersion");

  if (failedFields.length > 0) {
    return failPolicySnapshot(failedFields, diagnostics);
  }

  return {
    apiEnabled: apiEnabled!,
    policyRevision: policyRevision!,
    fundingModes: {
      router: {
        enabled: routerEnabled!,
        routerAddress: routerAddress!,
        activeSubmitterCount: activeSubmitterCount!,
        usdc: usdc!,
        chainId: chainId!,
      },
      sponsored: { enabled: sponsoredEnabled!, authorizedSignerCount: authorizedSignerCount! },
    },
    attribution: { accepted: accepted!, provenanceTier: provenanceTier! },
    limits: {
      maxRecordsPerRequest: maxRecordsPerRequest!,
      maxTagsPerRecord: maxTagsPerRecord!,
      maxTagsPerRequest: maxTagsPerRequest!,
    },
    risk: {
      maxFeePerRequestWei: maxFeePerRequestWei!,
      spendCapPerWindowWei: spendCapPerWindowWei!,
      windowSec: windowSec!,
    },
    finality: { confirmationDepth: confirmationDepth! },
    onchain: { policyPlugin: policyPlugin!, pluginVersion: pluginVersion! },
  };
}

function readLiveState(value: unknown): ChannelLiveState | null {
  const liveState = asRecord(value);
  if (!liveState) {
    return null;
  }

  const channelEthBalanceWei = stringField(liveState, "channelEthBalanceWei");
  const spentInWindowWei = stringField(liveState, "spentInWindowWei");
  const readBlockNumber = numberField(liveState, "readBlockNumber");

  return channelEthBalanceWei && spentInWindowWei && readBlockNumber !== null
    ? { channelEthBalanceWei, spentInWindowWei, readBlockNumber }
    : null;
}

function readAvailableCapabilities(
  payload: unknown,
  diagnostics?: ChannelCapabilitiesDiagnostics,
): ChannelCapabilitiesAvailableData | null {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }

  const identity = asRecord(record.identity) ? readIdentity(record.identity as ObjectRecord) : readIdentity(record);

  if ("policySnapshot" in record || "liveState" in record) {
    const policySnapshot = readPolicySnapshot(record.policySnapshot, diagnostics);
    const liveState = readLiveState(record.liveState);

    if (identity && policySnapshot && liveState && record.liveStateUnavailable === false) {
      return { identity, policySnapshot, liveState, liveStateUnavailable: false };
    }

    return null;
  }

  return readFlatCapabilities(record, diagnostics);
}

function readFlatCapabilities(
  record: ObjectRecord,
  diagnostics?: ChannelCapabilitiesDiagnostics,
): ChannelCapabilitiesAvailableData | null {
  const identity = readIdentity(record);
  const fundingModes = asRecord(record.fundingModes);
  const sponsored = asRecord(fundingModes?.sponsored);
  const risk = asRecord(record.risk);
  const onchain = asRecord(record.onchain);
  const policySnapshot = readPolicySnapshot(record, diagnostics);

  if (!identity || !sponsored || !risk || !onchain || !policySnapshot) {
    return null;
  }

  const channelEthBalanceWei = stringField(sponsored, "channelEthBalanceWei");
  const spentInWindowWei = stringField(risk, "spentInWindowWei");
  const readBlockNumber = numberField(onchain, "readBlockNumber");

  if (!channelEthBalanceWei || !spentInWindowWei || readBlockNumber === null) {
    return null;
  }

  return {
    identity,
    policySnapshot,
    liveState: { channelEthBalanceWei, spentInWindowWei, readBlockNumber },
    liveStateUnavailable: false,
  };
}

function buildUnavailableCapabilities(
  channelRef: string,
  unavailableReason: ChannelCapabilitiesUnavailableReason,
): ChannelCapabilitiesUnavailableData {
  return {
    identity: { channelId: channelRef, channelName: channelRef },
    policySnapshot: null,
    liveState: null,
    liveStateUnavailable: true,
    unavailableReason,
  };
}

function readUnavailableCapabilities(
  payload: unknown,
  fallbackChannelRef = "unknown",
): ChannelCapabilitiesUnavailableData | null {
  const record = asRecord(payload);
  if (!record || record.liveStateUnavailable !== true) {
    return null;
  }

  const identity = asRecord(record.identity) ? readIdentity(record.identity as ObjectRecord) : readIdentity(record);
  const reason = stringField(record, "unavailableReason");

  if (
    identity &&
    (reason === "channel-api-not-found" || reason === "no-policy" || reason === "live-state-unavailable")
  ) {
    return {
      identity,
      policySnapshot: null,
      liveState: null,
      liveStateUnavailable: true,
      unavailableReason: reason,
    };
  }

  return reason === "channel-api-not-found" || reason === "no-policy" || reason === "live-state-unavailable"
    ? buildUnavailableCapabilities(fallbackChannelRef, reason)
    : null;
}

export function channelCapabilitiesFromPayload(
  payload: unknown,
  fallbackChannelRef?: string,
  diagnostics?: ChannelCapabilitiesDiagnostics,
): ChannelCapabilitiesData | null {
  return readUnavailableCapabilities(payload, fallbackChannelRef) ?? readAvailableCapabilities(payload, diagnostics);
}

export function channelCapabilitiesUnavailableFromErrorPayload(
  payload: unknown,
  channelRef: string,
): ChannelCapabilitiesUnavailableData | null {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }

  const code = stringField(record, "code");
  const reason = asRecord(record.reason);
  const dependency = reason ? stringField(reason, "dependency") : null;
  const detail = reason ? stringField(reason, "detail") : null;
  const degraded = asRecord(record.degraded);

  if (code === "CHANNEL_NOT_FOUND") {
    return buildUnavailableCapabilities(channelRef, "channel-api-not-found");
  }

  if (code === "UPSTREAM_UNAVAILABLE" && dependency === "channel_api_policy") {
    return buildUnavailableCapabilities(channelRef, "no-policy");
  }

  if (
    code === "UPSTREAM_UNAVAILABLE" ||
    record.liveStateUnavailable === true ||
    degraded?.liveStateUnavailable === true ||
    degraded?.liveState === "unavailable" ||
    detail === "Live block number is unavailable"
  ) {
    return buildUnavailableCapabilities(channelRef, "live-state-unavailable");
  }

  return null;
}

export async function fetchChannelCapabilities(channelRef: string): Promise<ChannelCapabilitiesData | null> {
  const response = await fetch(`/api/internal/channel-capabilities?channelRef=${encodeURIComponent(channelRef)}`);
  let payload: unknown = null;

  try {
    payload = await response.clone().json();
  } catch (error) {
    const body = await response.text().catch(() => "");
    console.warn("[channelApi] response JSON parse failure:", {
      status: response.status,
      body: body.slice(0, RESPONSE_BODY_LOG_LIMIT),
      error,
    });
  }

  if (response.status === 404) {
    return channelCapabilitiesFromPayload(payload, channelRef);
  }

  if (!response.ok) {
    const errorPayload = asRecord(payload);
    const error = errorPayload ? stringField(errorPayload, "error") : null;
    throw new Error(error ?? `Channel capabilities request failed: ${response.status}`);
  }

  const capabilities = channelCapabilitiesFromPayload(payload, channelRef);
  if (!capabilities) {
    throw new Error("Invalid Channel capabilities response");
  }

  return capabilities;
}

export function getChannelBalanceHealth(capabilities: ChannelCapabilitiesData | null): ChannelBalanceHealth | null {
  if (!capabilities || capabilities.liveStateUnavailable) {
    return null;
  }

  const balanceWei = BigInt(capabilities.liveState.channelEthBalanceWei);
  const referenceFeeWei = BigInt(capabilities.policySnapshot.risk.maxFeePerRequestWei);

  if (referenceFeeWei <= 0n) {
    return {
      severity: "unavailable",
      warnThresholdWei: 0n,
      alertThresholdWei: 0n,
      balanceWei,
    };
  }

  const warnThresholdWei = referenceFeeWei * 10n;
  const alertThresholdWei = referenceFeeWei * 3n;

  if (balanceWei <= alertThresholdWei) {
    return { severity: "alert", warnThresholdWei, alertThresholdWei, balanceWei };
  }

  if (balanceWei <= warnThresholdWei) {
    return { severity: "warning", warnThresholdWei, alertThresholdWei, balanceWei };
  }

  return { severity: "healthy", warnThresholdWei, alertThresholdWei, balanceWei };
}

export function normalizeLiveProvenanceTier(value: LiveProvenanceTier): "SELF_ONLY" | "CONSENT_REQUIRED" | "ANY" {
  if (value === "self-only") return "SELF_ONLY";
  if (value === "consent-required") return "CONSENT_REQUIRED";
  return "ANY";
}
