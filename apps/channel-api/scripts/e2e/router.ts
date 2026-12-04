import {
  type HexAddress,
  type OperationResponse,
  type QuoteRequestBody,
  type QuoteResponse,
  type TxPlanResponse,
  toAuthorizedTagRequestTypedData,
  toRouterExecutionIntentTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { ChannelApiSettlementRouterABI } from "@ethereum-tag-service/contracts/abis";
import { type Hex, keccak256 } from "viem";
import { BASE_SEPOLIA_CHAIN_ID, USDC_TRANSFER_WITH_AUTHORIZATION_TYPES } from "./constants.ts";
import type { E2EContext } from "./context.ts";
import { probeColdTagPaymentRequired, verifyTxPlanSwapPathHash } from "./discovery.ts";
import { apiPost } from "./http.ts";
import {
  buildPayload,
  buildRequest,
  detailsFromOperation,
  detailsFromTxPlan,
  toContractAuth,
  toContractRequest,
  toContractRouterIntent,
  toContractUsdcAuthorization,
} from "./payloads.ts";
import { currentCapabilities } from "./probe.ts";
import { recordStep } from "./report.ts";
import { waitForOperationFinality } from "./scenario.ts";
import type { ScenarioRecord } from "./types.ts";
import { idempotencyKey } from "./utils.ts";

export async function runRouterScenario(context: E2EContext, attest: boolean, scenario: ScenarioRecord): Promise<void> {
  const capabilities = await currentCapabilities(context);
  const tagger = context.accounts.routerPayer.address as HexAddress;
  const payload = buildPayload(attest ? "router-attested" : "router-watcher");
  const request = buildRequest(context.config, capabilities, payload, tagger, 2);
  const planBody: QuoteRequestBody = { payload, request };
  const txPlanEndpoint = await probeColdTagPaymentRequired(context, scenario, planBody);

  await recordStep(scenario, "quote", "quote", async () => {
    const quote = await apiPost<QuoteResponse>(context.config, quotePath(context), { body: planBody });
    return {
      attributionMode: "self" as const,
      channel: quote.channelId,
      policyRevision: quote.policyRevision,
      requestHash: quote.requestHash,
    };
  });

  const plan = await recordStep(scenario, "create tx-plan", "submission", async () => {
    const response = await apiPost<TxPlanResponse>(context.config, txPlanEndpoint, {
      body: planBody,
      idempotencyKey: idempotencyKey(attest ? "tx-plan-attested" : "tx-plan-watcher"),
    });
    return detailsFromTxPlan(response);
  });

  await verifyTxPlanSwapPathHash(scenario, {
    channel: plan.request.channel,
    operationId: plan.operationId,
    policyRevision: plan.policyRevision,
    requestHash: plan.requestHash,
    swapPath: plan.router.swapPath as Hex,
    swapPathHash: plan.router.swapPathHash as Hex,
  });

  const signed = await recordStep(scenario, "sign router payloads", "signing", async () => ({
    attributionMode: "self" as const,
    channel: plan.request.channel,
    operationId: plan.operationId,
    policyRevision: plan.policyRevision,
    requestHash: plan.requestHash,
    result: await signRouterPayloads(context, plan),
  }));

  const txHash = await recordStep(scenario, "submit router tx", "submission", async () => {
    const hash = await submitRouterTransaction(context, plan, signed);
    return {
      attributionMode: "self" as const,
      channel: plan.request.channel,
      operationId: plan.operationId,
      policyRevision: plan.policyRevision,
      requestHash: plan.requestHash,
      result: hash,
      txHash: hash,
    };
  });

  await recordStep(scenario, "wait router receipt", "confirmation", async () => {
    const receipt = await context.publicClient.waitForTransactionReceipt({
      hash: txHash,
      timeout: context.config.finalityTimeoutMs,
    });
    if (receipt.status !== "success") {
      throw new Error("Router transaction reverted.");
    }
    return {
      attributionMode: "self" as const,
      channel: plan.request.channel,
      operationId: plan.operationId,
      policyRevision: plan.policyRevision,
      requestHash: plan.requestHash,
      txHash,
    };
  });

  if (attest) {
    await recordStep(scenario, "attest router tx", "submission", async () => {
      const operation = await apiPost<OperationResponse>(context.config, `/operations/${plan.operationId}/attest`, {
        body: { txHash },
        idempotencyKey: idempotencyKey("attest"),
      });
      return detailsFromOperation(operation);
    });
  }

  await waitForOperationFinality(context, scenario, plan.operationId, "self");
}

async function signRouterPayloads(context: E2EContext, plan: TxPlanResponse) {
  const payer = context.accounts.routerPayer;
  const requestSignature = await payer.signTypedData(toAuthorizedTagRequestTypedData(plan.request));
  const payerSignature = await payer.signTypedData(
    toRouterExecutionIntentTypedData(plan.router.address, plan.payerIntentTemplate),
  );
  const usdcAuthorization = {
    from: payer.address as HexAddress,
    to: plan.usdcAuthorizationTemplate.to,
    value: plan.usdcAuthorizationTemplate.value,
    validAfter: plan.usdcAuthorizationTemplate.validAfter,
    validBefore: plan.usdcAuthorizationTemplate.validBefore,
    nonce: plan.usdcAuthorizationTemplate.nonce,
  };
  const usdcSignature = await payer.signTypedData({
    domain: {
      name: context.config.usdcDomainName,
      version: context.config.usdcDomainVersion,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      verifyingContract: plan.router.usdc,
    },
    primaryType: "TransferWithAuthorization",
    types: USDC_TRANSFER_WITH_AUTHORIZATION_TYPES,
    message: {
      ...usdcAuthorization,
      value: BigInt(usdcAuthorization.value),
      validAfter: BigInt(usdcAuthorization.validAfter),
      validBefore: BigInt(usdcAuthorization.validBefore),
    },
  });

  return {
    auth: {
      requestSignature,
    },
    payerIntent: plan.payerIntentTemplate,
    payerSignature,
    usdcAuthorization: {
      ...usdcAuthorization,
      signature: usdcSignature,
    },
  };
}

async function submitRouterTransaction(
  context: E2EContext,
  plan: TxPlanResponse,
  signed: Awaited<ReturnType<typeof signRouterPayloads>>,
): Promise<Hex> {
  const swapPath = plan.router.swapPath as Hex;
  const computedSwapPathHash = keccak256(swapPath);
  if (computedSwapPathHash.toLowerCase() !== plan.router.swapPathHash.toLowerCase()) {
    throw new Error(
      `tx-plan router swapPath hash mismatch: expected ${plan.router.swapPathHash}, got ${computedSwapPathHash}`,
    );
  }

  return await context.routerWallet.writeContract({
    address: plan.router.address,
    abi: ChannelApiSettlementRouterABI,
    functionName: "executeWithUSDC",
    args: [
      plan.request.channel,
      toContractRequest(plan.request),
      plan.payload,
      toContractAuth(signed.auth),
      toContractUsdcAuthorization(signed.usdcAuthorization),
      toContractRouterIntent(signed.payerIntent),
      signed.payerSignature,
      swapPath,
    ],
  });
}

function quotePath(context: E2EContext): string {
  return `/channels/${encodeURIComponent(context.config.channelRef)}/quote`;
}
