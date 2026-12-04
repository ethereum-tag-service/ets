import { Address, Bytes, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import {
  Channel,
  ChannelApiPolicy,
  ChannelApiPolicySource,
  ChannelApiRequest,
  ChannelApiRequestLookup,
  ChannelApiRouterContext,
  ChannelApiTaggerEpoch,
} from "../generated/schema";
import { ChannelApiPolicyPlugin as ChannelApiPolicyPluginTemplate } from "../generated/templates";
import { ChannelApiPolicyPlugin as ChannelApiPolicyPluginContract } from "../generated/templates/ChannelApiPolicyPlugin/ChannelApiPolicyPlugin";
import { ONE, ZERO } from "../utils/constants";
import { logCritical } from "../utils/logCritical";
import { ensureUser } from "./User";

const ATTRIBUTION_ASSERTED = "ASSERTED";
const ATTRIBUTION_DELEGATED = "DELEGATED";
const ATTRIBUTION_SELF = "SELF";
const ATTRIBUTION_IMPLICIT_SELF = "IMPLICIT_SELF";

const FUNDING_DIRECT = "DIRECT";
const FUNDING_ROUTER = "ROUTER";
const FUNDING_SPONSORED = "SPONSORED";

const PROVENANCE_SELF_ONLY = "SELF_ONLY";
const PROVENANCE_CONSENT_REQUIRED = "CONSENT_REQUIRED";
const PROVENANCE_ANY = "ANY";

const FINALITY_CONFIRMED = "CONFIRMED";

function containsValue(values: string[], target: string): boolean {
  for (let i = 0; i < values.length; i++) {
    if (values[i] == target) {
      return true;
    }
  }

  return false;
}

function appendUnique(values: string[], target: string): string[] {
  if (containsValue(values, target)) {
    return values;
  }

  values.push(target);
  return values;
}

function removeValue(values: string[], target: string): string[] {
  const next = new Array<string>();

  for (let i = 0; i < values.length; i++) {
    if (values[i] != target) {
      next.push(values[i]);
    }
  }

  return next;
}

function toggleValue(values: string[], target: string, enabled: boolean): string[] {
  if (enabled) {
    return appendUnique(values, target);
  }

  return removeValue(values, target);
}

function syncChannelMirror(channelId: string, attributionModes: string[]): void {
  const channel = Channel.load(channelId);
  if (channel === null) {
    return;
  }

  channel.acceptedAttributionModes = attributionModes;
  channel.provenanceTier = deriveProvenanceTier(attributionModes);
  channel.save();
}

export function attributionModeFromValue(value: i32): string {
  if (value == 0) return ATTRIBUTION_ASSERTED;
  if (value == 1) return ATTRIBUTION_DELEGATED;
  if (value == 2) return ATTRIBUTION_SELF;
  if (value == 3) return ATTRIBUTION_IMPLICIT_SELF;

  logCritical("[ChannelApi] Unknown attribution mode {} - defaulting to IMPLICIT_SELF", [value.toString()]);
  return ATTRIBUTION_IMPLICIT_SELF;
}

/**
 * Shared attribution strength order (spec §6, mirrors
 * packages/channel-api-types/src/enums.ts attributionRank):
 * SELF and IMPLICIT_SELF share rank 2, DELEGATED is 1, ASSERTED is 0.
 * Unknown values follow attributionModeFromValue's IMPLICIT_SELF default.
 */
export function attributionRankFromValue(value: i32): i32 {
  if (value == 0) return 0;
  if (value == 1) return 1;
  return 2;
}

export function fundingModeFromValue(value: i32): string {
  if (value == 0) return FUNDING_DIRECT;
  if (value == 1) return FUNDING_ROUTER;
  if (value == 2) return FUNDING_SPONSORED;

  logCritical("[ChannelApi] Unknown funding mode {} - defaulting to DIRECT", [value.toString()]);
  return FUNDING_DIRECT;
}

export function deriveProvenanceTier(attributionModes: string[]): string {
  if (containsValue(attributionModes, ATTRIBUTION_ASSERTED)) {
    return PROVENANCE_ANY;
  }

  if (containsValue(attributionModes, ATTRIBUTION_DELEGATED)) {
    return PROVENANCE_CONSENT_REQUIRED;
  }

  return PROVENANCE_SELF_ONLY;
}

function createPolicyTemplateIfNeeded(policyAddress: Address, event: ethereum.Event): void {
  const policyId = policyAddress.toHex();
  let source = ChannelApiPolicySource.load(policyId);
  if (source !== null) {
    return;
  }

  source = new ChannelApiPolicySource(policyId);
  source.firstSeenBlock = event.block.number;
  source.save();

  ChannelApiPolicyPluginTemplate.create(policyAddress);
}

function initializePolicyDefaults(policy: ChannelApiPolicy, channelId: string, policyAddress: Address): void {
  policy.channel = channelId;
  policy.policyAddress = policyAddress.toHexString();
  policy.apiEnabled = false;
  policy.fundingModes = [FUNDING_DIRECT];
  policy.attributionModes = [];
  policy.signerCount = ZERO;
  policy.routerSubmitterCount = ZERO;
  policy.maxFeePerRequestWei = ZERO;
  policy.spendCapPerWindowWei = ZERO;
  policy.spendCapWindowSec = ZERO;
  policy.maxRecordsPerRequest = ZERO;
  policy.maxTagsPerRecord = ZERO;
  policy.maxTagsPerRequest = ZERO;
  policy.lifetimeRequests = ZERO;
  policy.currentPolicyRevision = ZERO;
}

function logPolicyReadReverted(channelAddress: Address, callName: string): void {
  log.warning("[ChannelApi] {} reverted for channel {} while refreshing policy", [
    callName,
    channelAddress.toHexString(),
  ]);
}

function loadPolicyOrWarn(channelAddress: Address, callerName: string): ChannelApiPolicy | null {
  const policy = ChannelApiPolicy.load(channelAddress.toHex());
  if (policy === null) {
    log.warning("[ChannelApi] {} called for channel {} but policy missing - event lost", [
      callerName,
      channelAddress.toHexString(),
    ]);
  }

  return policy;
}

export function loadOrInitPolicy(
  channelAddress: Address,
  policyAddress: Address,
  event: ethereum.Event,
): ChannelApiPolicy | null {
  if (policyAddress.equals(Address.zero())) {
    log.warning("[ChannelApi] loadOrInitPolicy called with zero policyAddress for channel {}", [
      channelAddress.toHex(),
    ]);
    return null;
  }

  createPolicyTemplateIfNeeded(policyAddress, event);

  const channelId = channelAddress.toHex();
  let policy = ChannelApiPolicy.load(channelId);
  if (policy === null) {
    policy = new ChannelApiPolicy(channelId);
    initializePolicyDefaults(policy, channelId, policyAddress);
  }

  policy.channel = channelId;
  policy.policyAddress = policyAddress.toHexString();
  policy.save();

  return policy;
}

export function refreshPolicyFromChain(
  channelAddress: Address,
  policyAddress: Address,
  event: ethereum.Event,
): ChannelApiPolicy | null {
  const channelId = channelAddress.toHex();
  const policy = loadOrInitPolicy(channelAddress, policyAddress, event);
  if (policy === null) {
    return null;
  }

  const contract = ChannelApiPolicyPluginContract.bind(policyAddress);

  const apiEnabledCall = contract.try_apiEnabled(channelAddress);
  if (!apiEnabledCall.reverted) {
    policy.apiEnabled = apiEnabledCall.value;
  } else {
    logPolicyReadReverted(channelAddress, "apiEnabled");
  }

  const fundingModes = [FUNDING_DIRECT];
  const routerEnabledCall = contract.try_isFundingModeEnabled(channelAddress, 1);
  if (!routerEnabledCall.reverted && routerEnabledCall.value) {
    fundingModes.push(FUNDING_ROUTER);
  } else if (routerEnabledCall.reverted) {
    logPolicyReadReverted(channelAddress, "isFundingModeEnabled(ROUTER)");
  }

  const sponsoredEnabledCall = contract.try_isFundingModeEnabled(channelAddress, 2);
  if (!sponsoredEnabledCall.reverted && sponsoredEnabledCall.value) {
    fundingModes.push(FUNDING_SPONSORED);
  } else if (sponsoredEnabledCall.reverted) {
    logPolicyReadReverted(channelAddress, "isFundingModeEnabled(SPONSORED)");
  }
  policy.fundingModes = fundingModes;

  const attributionModes = new Array<string>();
  const assertedAcceptedCall = contract.try_isAttributionModeAccepted(channelAddress, 0);
  if (!assertedAcceptedCall.reverted && assertedAcceptedCall.value) {
    attributionModes.push(ATTRIBUTION_ASSERTED);
  } else if (assertedAcceptedCall.reverted) {
    logPolicyReadReverted(channelAddress, "isAttributionModeAccepted(ASSERTED)");
  }

  const delegatedAcceptedCall = contract.try_isAttributionModeAccepted(channelAddress, 1);
  if (!delegatedAcceptedCall.reverted && delegatedAcceptedCall.value) {
    attributionModes.push(ATTRIBUTION_DELEGATED);
  } else if (delegatedAcceptedCall.reverted) {
    logPolicyReadReverted(channelAddress, "isAttributionModeAccepted(DELEGATED)");
  }

  const selfAcceptedCall = contract.try_isAttributionModeAccepted(channelAddress, 2);
  if (!selfAcceptedCall.reverted && selfAcceptedCall.value) {
    attributionModes.push(ATTRIBUTION_SELF);
  } else if (selfAcceptedCall.reverted) {
    logPolicyReadReverted(channelAddress, "isAttributionModeAccepted(SELF)");
  }
  policy.attributionModes = attributionModes;

  const revisionCall = contract.try_policyRevision(channelAddress);
  if (!revisionCall.reverted) {
    policy.currentPolicyRevision = revisionCall.value;
  } else {
    logPolicyReadReverted(channelAddress, "policyRevision");
  }

  const maxFeeCall = contract.try_maxFeePerRequestWei(channelAddress);
  if (!maxFeeCall.reverted) {
    policy.maxFeePerRequestWei = maxFeeCall.value;
  } else {
    logPolicyReadReverted(channelAddress, "maxFeePerRequestWei");
  }

  const spendWindowCall = contract.try_spendCapPerWindowWei(channelAddress);
  if (!spendWindowCall.reverted) {
    policy.spendCapPerWindowWei = spendWindowCall.value.getCap();
    policy.spendCapWindowSec = spendWindowCall.value.getWindowSec();
  } else {
    logPolicyReadReverted(channelAddress, "spendCapPerWindowWei");
  }

  const maxRecordsCall = contract.try_maxRecordsPerRequest(channelAddress);
  if (!maxRecordsCall.reverted) {
    policy.maxRecordsPerRequest = maxRecordsCall.value;
  } else {
    logPolicyReadReverted(channelAddress, "maxRecordsPerRequest");
  }

  const maxTagsPerRecordCall = contract.try_maxTagsPerRecord(channelAddress);
  if (!maxTagsPerRecordCall.reverted) {
    policy.maxTagsPerRecord = maxTagsPerRecordCall.value;
  } else {
    logPolicyReadReverted(channelAddress, "maxTagsPerRecord");
  }

  const maxTagsPerRequestCall = contract.try_maxTagsPerRequest(channelAddress);
  if (!maxTagsPerRequestCall.reverted) {
    policy.maxTagsPerRequest = maxTagsPerRequestCall.value;
  } else {
    logPolicyReadReverted(channelAddress, "maxTagsPerRequest");
  }

  policy.save();
  syncChannelMirror(channelId, policy.attributionModes);

  return policy;
}

export function ensureChannelApiPolicyForChannel(
  channelAddress: Address,
  policyAddress: Address,
  event: ethereum.Event,
): ChannelApiPolicy | null {
  return refreshPolicyFromChain(channelAddress, policyAddress, event);
}

export function updatePolicyApiEnabled(channelAddress: Address, enabled: boolean): void {
  const policy = loadPolicyOrWarn(channelAddress, "updatePolicyApiEnabled");
  if (policy === null) {
    return;
  }

  policy.apiEnabled = enabled;
  policy.save();
}

export function updatePolicyFundingMode(channelAddress: Address, mode: string, enabled: boolean): void {
  const policy = loadPolicyOrWarn(channelAddress, "updatePolicyFundingMode");
  if (policy === null) {
    return;
  }

  policy.fundingModes = toggleValue(policy.fundingModes, mode, enabled);
  policy.save();
}

export function updatePolicyAttributionMode(channelAddress: Address, mode: string, enabled: boolean): void {
  const policy = loadPolicyOrWarn(channelAddress, "updatePolicyAttributionMode");
  if (policy === null) {
    return;
  }

  policy.attributionModes = toggleValue(policy.attributionModes, mode, enabled);
  policy.save();
  syncChannelMirror(channelAddress.toHex(), policy.attributionModes);
}

function decrementBigInt(value: GraphBigInt): GraphBigInt {
  if (value.le(ZERO)) {
    return ZERO;
  }

  return value.minus(ONE);
}

export function incrementPolicySignerCount(channelAddress: Address): void {
  const policy = loadPolicyOrWarn(channelAddress, "incrementPolicySignerCount");
  if (policy === null) {
    return;
  }

  policy.signerCount = policy.signerCount.plus(ONE);
  policy.save();
}

export function decrementPolicySignerCount(channelAddress: Address): void {
  const policy = loadPolicyOrWarn(channelAddress, "decrementPolicySignerCount");
  if (policy === null) {
    return;
  }

  policy.signerCount = decrementBigInt(policy.signerCount);
  policy.save();
}

export function incrementPolicyRouterSubmitterCount(channelAddress: Address): void {
  const policy = loadPolicyOrWarn(channelAddress, "incrementPolicyRouterSubmitterCount");
  if (policy === null) {
    return;
  }

  policy.routerSubmitterCount = policy.routerSubmitterCount.plus(ONE);
  policy.save();
}

export function decrementPolicyRouterSubmitterCount(channelAddress: Address): void {
  const policy = loadPolicyOrWarn(channelAddress, "decrementPolicyRouterSubmitterCount");
  if (policy === null) {
    return;
  }

  policy.routerSubmitterCount = decrementBigInt(policy.routerSubmitterCount);
  policy.save();
}

export function updatePolicyRiskCaps(
  channelAddress: Address,
  maxFeePerRequestWei: GraphBigInt,
  spendCapPerWindowWei: GraphBigInt,
  spendCapWindowSec: GraphBigInt,
): void {
  const policy = loadPolicyOrWarn(channelAddress, "updatePolicyRiskCaps");
  if (policy === null) {
    return;
  }

  policy.maxFeePerRequestWei = maxFeePerRequestWei;
  policy.spendCapPerWindowWei = spendCapPerWindowWei;
  policy.spendCapWindowSec = spendCapWindowSec;
  policy.save();
}

export function updatePolicyRequestSizeLimits(
  channelAddress: Address,
  maxRecordsPerRequest: GraphBigInt,
  maxTagsPerRecord: GraphBigInt,
  maxTagsPerRequest: GraphBigInt,
): void {
  const policy = loadPolicyOrWarn(channelAddress, "updatePolicyRequestSizeLimits");
  if (policy === null) {
    return;
  }

  policy.maxRecordsPerRequest = maxRecordsPerRequest;
  policy.maxTagsPerRecord = maxTagsPerRecord;
  policy.maxTagsPerRequest = maxTagsPerRequest;
  policy.save();
}

export function updatePolicyRevision(channelAddress: Address, newRevision: GraphBigInt): void {
  const policy = loadPolicyOrWarn(channelAddress, "updatePolicyRevision");
  if (policy === null) {
    return;
  }

  policy.currentPolicyRevision = newRevision;
  policy.save();
}

export function storeRouterExecutionContext(
  requestHash: Bytes,
  settlementPayer: Address,
  totalFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  const id = requestHash.toHexString();
  let context = ChannelApiRouterContext.load(id);
  if (context === null) {
    context = new ChannelApiRouterContext(id);
    context.txHash = event.transaction.hash;
  }

  context.txHash = event.transaction.hash;
  context.settlementPayer = ensureUser(settlementPayer, event).id;
  context.totalFeeWei = totalFeeWei;
  context.save();
}

export function upsertChannelApiRequest(
  channelAddress: Address,
  requestHash: Bytes,
  attributionMode: string,
  fundingMode: string,
  policyAddress: Address,
  event: ethereum.Event,
): ChannelApiRequest {
  const id = requestHash.toHexString();
  let request = ChannelApiRequest.load(id);
  const created = request === null;

  if (request === null) {
    request = new ChannelApiRequest(id);
    request.requestHash = requestHash;
    request.totalFeeWei = ZERO;
    request.targetDataFeeWei = ZERO;
    request.recordCount = ZERO;
  }

  request.requestHash = requestHash;
  request.txHash = event.transaction.hash;
  request.channel = channelAddress.toHex();
  request.fundingMode = fundingMode;
  request.attributionMode = attributionMode;
  request.gasSponsor = ensureUser(event.transaction.from, event).id;
  request.feeSponsor = ensureUser(channelAddress, event).id;
  request.blockNumber = event.block.number;
  request.finalityStatus = FINALITY_CONFIRMED;

  const routerContext = ChannelApiRouterContext.load(id);
  if (routerContext !== null && fundingMode == FUNDING_ROUTER) {
    request.settlementPayer = routerContext.settlementPayer;
    request.totalFeeWei = routerContext.totalFeeWei;
  } else {
    request.settlementPayer = null;
  }

  request.save();

  const lookupId = event.transaction.hash.toHexString();
  let lookup = ChannelApiRequestLookup.load(lookupId);
  if (lookup === null) {
    lookup = new ChannelApiRequestLookup(lookupId);
  } else if (lookup.request != request.id) {
    log.warning("[ChannelApi] ChannelApiRequestLookup {} overwritten from {} to {}", [
      lookupId,
      lookup.request,
      request.id,
    ]);
  }
  lookup.request = request.id;
  lookup.save();

  const policy = loadOrInitPolicy(channelAddress, policyAddress, event);
  if (policy !== null && created) {
    policy.lifetimeRequests = policy.lifetimeRequests.plus(ONE);
    policy.save();
  }

  return request;
}

export function getChannelApiRequestByTransactionHash(txHash: Bytes): ChannelApiRequest | null {
  const lookup = ChannelApiRequestLookup.load(txHash.toHexString());
  if (lookup === null) {
    return null;
  }

  return ChannelApiRequest.load(lookup.request);
}

export function recordChannelApiOperation(txHash: Bytes, taggingFeeWei: GraphBigInt): ChannelApiRequest | null {
  const request = getChannelApiRequestByTransactionHash(txHash);
  if (request === null) {
    return null;
  }

  request.recordCount = request.recordCount.plus(ONE);
  if (request.fundingMode != FUNDING_ROUTER || request.settlementPayer === null) {
    request.totalFeeWei = request.totalFeeWei.plus(taggingFeeWei);
  }
  request.save();

  return request;
}

/**
 * Adds one TargetDataFeeAccrued amount to the request joined by txHash.
 * Router-mode totals already mirror the router's quote, which includes the
 * target-data fee, so only the per-request targetDataFeeWei moves there.
 */
export function recordChannelApiTargetDataFee(txHash: Bytes, targetDataFeeWei: GraphBigInt): void {
  const request = getChannelApiRequestByTransactionHash(txHash);
  if (request === null) {
    return;
  }

  request.targetDataFeeWei = request.targetDataFeeWei.plus(targetDataFeeWei);
  if (request.fundingMode != FUNDING_ROUTER || request.settlementPayer === null) {
    request.totalFeeWei = request.totalFeeWei.plus(targetDataFeeWei);
  }
  request.save();
}

export function recordTaggerEpoch(tagger: Address, newEpoch: GraphBigInt, event: ethereum.Event): void {
  const entity = new ChannelApiTaggerEpoch(tagger.toHex());
  entity.taggerUser = ensureUser(tagger, event).id;
  entity.epoch = newEpoch;
  entity.blockNumber = event.block.number;
  entity.timestamp = event.block.timestamp;
  entity.save();
}
