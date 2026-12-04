import { ensureChannel } from "../entities/Channel";
import {
  attributionModeFromValue,
  decrementPolicyRouterSubmitterCount,
  decrementPolicySignerCount,
  fundingModeFromValue,
  incrementPolicyRouterSubmitterCount,
  incrementPolicySignerCount,
  loadOrInitPolicy,
  recordTaggerEpoch,
  refreshPolicyFromChain,
  storeRouterExecutionContext,
  updatePolicyApiEnabled,
  updatePolicyAttributionMode,
  updatePolicyFundingMode,
  updatePolicyRequestSizeLimits,
  updatePolicyRevision,
  updatePolicyRiskCaps,
  upsertChannelApiRequest,
} from "../entities/ChannelApi";
import {
  ApiEnabledChanged,
  AttributionModeToggled,
  ChannelPolicyInstalled,
  FundingModeToggled,
  PolicyRevisionBumped,
  RequestAuthorized,
  RequestSizeLimitsUpdated,
  RiskCapsUpdated,
  RouterSubmitterAdded,
  RouterSubmitterDisabledByEmergency,
  RouterSubmitterRemoved,
  SignerAdded,
  SignerRemoved,
  TaggerEpochBumped,
} from "../generated/templates/ChannelApiPolicyPlugin/ChannelApiPolicyPlugin";
import {
  RouterExecuted,
  RouterExecutionIntentConsumed,
} from "../generated/templates/ChannelApiSettlementRouter/ChannelApiSettlementRouter";

export function handleChannelPolicyInstalled(event: ChannelPolicyInstalled): void {
  ensureChannel(event.params.channel, event);
  refreshPolicyFromChain(event.params.channel, event.address, event);
}

export function handleApiEnabledChanged(event: ApiEnabledChanged): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  updatePolicyApiEnabled(event.params.channel, event.params.enabled);
}

export function handleFundingModeToggled(event: FundingModeToggled): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  updatePolicyFundingMode(event.params.channel, fundingModeFromValue(event.params.mode), event.params.enabled);
}

export function handleAttributionModeToggled(event: AttributionModeToggled): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  updatePolicyAttributionMode(event.params.channel, attributionModeFromValue(event.params.mode), event.params.enabled);
}

export function handleSignerAdded(event: SignerAdded): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  incrementPolicySignerCount(event.params.channel);
}

export function handleSignerRemoved(event: SignerRemoved): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  decrementPolicySignerCount(event.params.channel);
}

export function handleRouterSubmitterAdded(event: RouterSubmitterAdded): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  incrementPolicyRouterSubmitterCount(event.params.channel);
}

export function handleRouterSubmitterRemoved(event: RouterSubmitterRemoved): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  decrementPolicyRouterSubmitterCount(event.params.channel);
}

export function handleRiskCapsUpdated(event: RiskCapsUpdated): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  updatePolicyRiskCaps(
    event.params.channel,
    event.params.maxFeePerRequestWei,
    event.params.spendCapPerWindowWei,
    event.params.windowSec,
  );
}

export function handleRequestSizeLimitsUpdated(event: RequestSizeLimitsUpdated): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  updatePolicyRequestSizeLimits(
    event.params.channel,
    event.params.maxRecords,
    event.params.maxTagsPerRecord,
    event.params.maxTags,
  );
}

export function handleRequestAuthorized(event: RequestAuthorized): void {
  ensureChannel(event.params.channel, event);
  loadOrInitPolicy(event.params.channel, event.address, event);
  upsertChannelApiRequest(
    event.params.channel,
    event.params.requestHash,
    attributionModeFromValue(event.params.attributionMode),
    fundingModeFromValue(event.params.fundingMode),
    event.address,
    event,
  );
}

export function handleRouterSubmitterDisabledByEmergency(event: RouterSubmitterDisabledByEmergency): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  decrementPolicyRouterSubmitterCount(event.params.channel);
}

export function handleTaggerEpochBumped(event: TaggerEpochBumped): void {
  recordTaggerEpoch(event.params.tagger, event.params.newEpoch, event);
}

export function handlePolicyRevisionBumped(event: PolicyRevisionBumped): void {
  loadOrInitPolicy(event.params.channel, event.address, event);
  updatePolicyRevision(event.params.channel, event.params.newRevision);
}

export function handleRouterExecutionIntentConsumed(event: RouterExecutionIntentConsumed): void {
  storeRouterExecutionContext(event.params.requestHash, event.params.payer, event.params.quotedTotalFeeWei, event);
}

export function handleRouterExecuted(event: RouterExecuted): void {
  storeRouterExecutionContext(event.params.requestHash, event.params.payer, event.params.totalFeeWei, event);
}
