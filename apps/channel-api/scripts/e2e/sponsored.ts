import {
  type AuthorizationBundle,
  type AuthorizedTagRequest,
  type ChannelCapabilities,
  type Delegation,
  type HexAddress,
  type QuoteResponse,
  type TagRequestBody,
  type TagResponse,
  toAuthorizedTagRequestTypedData,
  toDelegationTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { IChannelApiPolicyABI } from "@ethereum-tag-service/contracts/abis";
import type { E2EContext } from "./context.ts";
import { apiPost } from "./http.ts";
import {
  buildPayload,
  buildRequest,
  buildTargetDataPayload,
  claimForSponsoredMode,
  detailsFromTagResponse,
} from "./payloads.ts";
import { currentCapabilities } from "./probe.ts";
import { recordStep } from "./report.ts";
import { waitForOperationFinality } from "./scenario.ts";
import type { ScenarioRecord, SponsoredMode } from "./types.ts";
import { idempotencyKey } from "./utils.ts";

export async function runSponsoredScenario(
  context: E2EContext,
  mode: SponsoredMode,
  scenario: ScenarioRecord,
  options: { targetData?: boolean } = {},
): Promise<void> {
  const capabilities = await currentCapabilities(context);
  const tagger = context.accounts.tagger.address as HexAddress;
  // With targetData, the input carries a non-empty version-1 ETS Target
  // Metadata v0 envelope so the quote → sign → submit flow proves the
  // exact-bytes observation path, not just the empty envelope.
  const label = options.targetData ? `sponsored-${mode}-target-data` : `sponsored-${mode}`;
  const payload = options.targetData ? buildTargetDataPayload(label) : buildPayload(label);
  const request = buildRequest(context.config, capabilities, payload, tagger, claimForSponsoredMode(mode));
  const bodyBase = { payload, request };

  await recordStep(scenario, "quote", "quote", async () => {
    const quote = await apiPost<QuoteResponse>(context.config, quotePath(context), { body: bodyBase });
    return {
      channel: quote.channelId,
      policyRevision: quote.policyRevision,
      requestHash: quote.requestHash,
    };
  });

  const auth = await recordStep(scenario, "sign request", "signing", async () => ({
    attributionMode: mode,
    channel: request.channel,
    policyRevision: request.policyRevision,
    result: await buildSponsoredAuth(context, mode, capabilities, request),
  }));

  const tagBody: TagRequestBody = { ...bodyBase, auth };
  const response = await recordStep(scenario, "submit tag", "submission", async () => {
    const submitted = await apiPost<TagResponse>(context.config, tagPath(context), {
      body: tagBody,
      idempotencyKey: idempotencyKey(`tag-${options.targetData ? `${mode}-target-data` : mode}`),
    });
    return detailsFromTagResponse(submitted, request);
  });

  await waitForOperationFinality(context, scenario, response.operationId, mode);
}

async function buildSponsoredAuth(
  context: E2EContext,
  mode: SponsoredMode,
  capabilities: ChannelCapabilities,
  request: AuthorizedTagRequest,
): Promise<AuthorizationBundle> {
  if (mode === "self") {
    return {
      requestSignature: await context.accounts.tagger.signTypedData(toAuthorizedTagRequestTypedData(request)),
    };
  }

  const requestSignature = await context.accounts.authorizedSigner.signTypedData(
    toAuthorizedTagRequestTypedData(request),
  );
  if (mode === "asserted") return { requestSignature };

  const taggerEpoch = await context.publicClient.readContract({
    address: capabilities.onchain.policyPlugin,
    abi: IChannelApiPolicyABI,
    functionName: "taggerEpoch",
    args: [request.tagger],
  });
  const delegation: Delegation = {
    version: 1,
    tagger: request.tagger,
    channel: request.channel,
    validUntil: request.deadline,
    epoch: String(taggerEpoch),
    chainId: request.chainId,
  };
  return {
    requestSignature,
    delegation,
    delegationSignature: await context.accounts.tagger.signTypedData(
      toDelegationTypedData(capabilities.onchain.policyPlugin, delegation),
    ),
  };
}

function quotePath(context: E2EContext): string {
  return `/channels/${encodeURIComponent(context.config.channelRef)}/quote`;
}

function tagPath(context: E2EContext): string {
  return `/channels/${encodeURIComponent(context.config.channelRef)}/tag`;
}
