import { Buffer } from "node:buffer";
import type { HexAddress, QuoteRequestBody } from "@ethereum-tag-service/channel-api-types";
import { type Hex, keccak256 } from "viem";
import type { E2EContext } from "./context.ts";
import { apiPostRaw } from "./http.ts";
import { recordStep } from "./report.ts";
import type { ScenarioRecord } from "./types.ts";

interface PaymentRequiredBody {
  x402Version: number;
  error: string;
  resource: {
    url: string;
  };
  accepts: Array<{
    network: string;
    payTo: HexAddress;
    price: string;
    scheme: string;
    extensions?: {
      "ets-router-flow"?: {
        routerAddress: HexAddress;
        txPlanEndpoint: string;
      };
    };
  }>;
}

export async function probeColdTagPaymentRequired(
  context: E2EContext,
  scenario: ScenarioRecord,
  body: QuoteRequestBody,
): Promise<string> {
  return await recordStep(scenario, "cold tag payment probe", "discovery", async () => {
    const response = await apiPostRaw(context.config, tagPath(context), { body });
    if (response.status !== 402) {
      throw new Error(`Expected cold tag probe to return HTTP 402; got HTTP ${response.status}`);
    }

    const paymentRequired = assertPaymentRequiredBody(response.body);
    const header = response.headers.get("payment-required");
    if (!header) throw new Error("HTTP 402 response is missing PAYMENT-REQUIRED header");
    const headerBody = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    if (JSON.stringify(headerBody) !== JSON.stringify(paymentRequired)) {
      throw new Error("HTTP 402 body and PAYMENT-REQUIRED header diverge");
    }

    const accept = paymentRequired.accepts[0];
    if (accept.scheme !== "exact") throw new Error("HTTP 402 x402 accept entry must use exact scheme");
    if (!/^0x[a-fA-F0-9]{40}$/.test(accept.payTo)) throw new Error("HTTP 402 x402 payTo is not an address");
    const routerFlow = accept.extensions?.["ets-router-flow"];
    if (!routerFlow?.txPlanEndpoint) throw new Error("HTTP 402 is missing ETS router txPlanEndpoint");

    return {
      channel: body.request.channel,
      policyRevision: String(body.request.policyRevision),
      result: relativeApiPath(context, routerFlow.txPlanEndpoint),
    };
  });
}

export async function verifyTxPlanSwapPathHash(
  scenario: ScenarioRecord,
  input: {
    channel: HexAddress;
    operationId: string;
    policyRevision: string;
    requestHash: Hex;
    swapPath: Hex;
    swapPathHash: Hex;
  },
): Promise<void> {
  await recordStep(scenario, "verify tx-plan swap path", "discovery", async () => {
    const computed = keccak256(input.swapPath);
    if (computed.toLowerCase() !== input.swapPathHash.toLowerCase()) {
      throw new Error(`tx-plan swapPath hash mismatch: expected ${input.swapPathHash}, got ${computed}`);
    }
    return {
      channel: input.channel,
      operationId: input.operationId,
      policyRevision: input.policyRevision,
      requestHash: input.requestHash,
    };
  });
}

function assertPaymentRequiredBody(body: unknown): PaymentRequiredBody {
  if (!body || typeof body !== "object") throw new Error("HTTP 402 body is not an object");
  const candidate = body as Partial<PaymentRequiredBody>;
  if (candidate.x402Version !== 2) throw new Error("HTTP 402 body is not x402Version 2");
  if (candidate.error !== "Payment required") throw new Error("HTTP 402 body has unexpected error");
  if (!Array.isArray(candidate.accepts) || candidate.accepts.length === 0) {
    throw new Error("HTTP 402 body is missing accepts entries");
  }
  return candidate as PaymentRequiredBody;
}

function relativeApiPath(context: E2EContext, endpoint: string): string {
  const base = new URL(`${context.config.apiBaseUrl}/`);
  const url = new URL(endpoint, base);
  if (url.origin !== base.origin) {
    throw new Error(`txPlanEndpoint origin ${url.origin} does not match API origin ${base.origin}`);
  }

  const basePath = base.pathname.replace(/\/$/, "");
  let path = url.pathname;
  if (basePath && path.startsWith(`${basePath}/`)) {
    path = path.slice(basePath.length);
  }
  return `${path}${url.search}`;
}

function tagPath(context: E2EContext): string {
  return `/channels/${encodeURIComponent(context.config.channelRef)}/tag`;
}
