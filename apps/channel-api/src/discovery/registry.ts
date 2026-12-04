import {
  channelApiErrorSchema,
  channelCapabilitiesSchema,
  operationResponseSchema,
  quoteRequestBodySchema,
  quoteResponseSchema,
  tagRequestBodySchema,
  tagResponseSchema,
  txPlanResponseSchema,
} from "@ethereum-tag-service/channel-api-types";
import { type ChannelApiDiscoveryConfig, buildChannelApiPublicUrl } from "./config.js";
import { buildLlmsTxt as buildLlmsTxtDocument } from "./llms-txt.js";

export type ChannelApiDiscoveryMethod = "GET" | "POST";
export type ChannelApiDiscoveryAuth = "none" | "idempotency-key" | "signed-request" | "router-attestation";
export type ChannelApiDiscoveryValidationOutcome = "ok" | "invalid" | "skipped";
export type X402Scheme = "exact";

export const CHANNEL_API_DISCOVERY_CACHE_CONTROL = "public, max-age=60";
export const CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL = "no-store";

export interface ChannelApiDiscoverySchemaRef {
  name: string;
  schema: unknown;
}

export interface X402Price {
  amount: string;
  currency: "USD";
  mode: "fixed";
}

export interface X402PaymentMetadata {
  network: ChannelApiDiscoveryConfig["network"];
  payTo: ChannelApiDiscoveryConfig["payTo"];
  price: X402Price;
  scheme: X402Scheme;
}

export interface ChannelApiX402RouterFlowExtension {
  routerAddress: ChannelApiDiscoveryConfig["payTo"];
  channelRef: string;
  channelAddress: "resolved-by-tx-plan";
  txPlanEndpoint: string;
  payerIntentTemplateSource: "tx-plan";
  payerIntentTemplate: { source: "tx-plan" };
  usdcAddress: "returned-by-tx-plan";
  swapPath: "returned-by-tx-plan";
  swapPathHash: "returned-by-tx-plan";
  usdcMaxIn: "returned-by-tx-plan";
  maxUsdcIn: "returned-by-tx-plan";
  quoteCeiling: "tx-plan returns the request-specific USDC ceiling after quoting";
  gas: {
    payerNeedsNativeGas: true;
    note: "The payer or broadcaster still needs native ETH for gas; ETS x402 discovery does not advertise a paymaster or relay.";
  };
}

export type X402AcceptsEntry = Omit<X402PaymentMetadata, "price"> & {
  price: string;
  extensions?: {
    "ets-router-flow": ChannelApiX402RouterFlowExtension;
  };
};

export interface ChannelApiX402Extensions {
  ets: {
    version: 1;
    flow: "router-mediated-settlement";
    routerAddress: ChannelApiDiscoveryConfig["payTo"];
    settlement: {
      chainId: number;
      network: ChannelApiDiscoveryConfig["network"];
    };
    txPlan: {
      operationId: "channels_channelRef_tx_plan";
      url: string;
    };
    routerFlow: ChannelApiX402RouterFlowExtension;
    payerIntentTemplate: "returned-by-tx-plan";
    swapPathHash: "returned-by-tx-plan";
    usdcMaxIn: "returned-by-tx-plan";
  };
}

export interface ChannelApiDiscoveryRoute {
  auth: ChannelApiDiscoveryAuth;
  method: ChannelApiDiscoveryMethod;
  operationId: string;
  path: string;
  responseSchema: ChannelApiDiscoverySchemaRef;
  summary: string;
  tags: string[];
  requestSchema?: ChannelApiDiscoverySchemaRef;
  successStatus?: "200" | "202";
  x402?: {
    payable: true;
    resourceOrder: number;
    buildExtensions: (context: X402ExtensionContext) => ChannelApiX402Extensions;
  };
  x402ResourceOrder?: number;
}

export interface X402ExtensionContext {
  config: ChannelApiDiscoveryConfig;
  pathParams: Record<string, string>;
  route: ChannelApiDiscoveryRoute;
}

export interface X402PaymentRequiredResponse {
  x402Version: 2;
  error: "Payment required";
  resource: {
    description: string;
    mimeType: "application/json";
    url: string;
  };
  accepts: X402AcceptsEntry[];
  extensions: Record<string, never>;
}

export interface WellKnownX402Document {
  version: 1;
  resources: string[];
  description: string;
  ownershipProofs: [];
  instructions: string;
}

type DiscoveryCacheKind = "llms" | "openapi" | "well-known-x402";

const discoveryDocumentCache = new Map<string, unknown>();

const channelListResponseSchema = {
  type: "object",
  required: ["channels", "total", "_meta"],
  properties: {
    channels: { type: "array" },
    total: { type: "integer", minimum: 0 },
    _meta: { type: "object" },
  },
} as const;

const operationAttestationRequestSchema = {
  type: "object",
  required: ["txHash"],
  properties: {
    txHash: { type: "string", pattern: "^0x" },
    routerFunding: { type: "object" },
  },
} as const;

const schemas = {
  ChannelApiError: { name: "ChannelApiError", schema: channelApiErrorSchema },
  ChannelCapabilities: { name: "ChannelCapabilities", schema: channelCapabilitiesSchema },
  ChannelListResponse: { name: "ChannelListResponse", schema: channelListResponseSchema },
  OperationAttestationRequest: { name: "OperationAttestationRequest", schema: operationAttestationRequestSchema },
  OperationResponse: { name: "OperationResponse", schema: operationResponseSchema },
  QuoteRequestBody: { name: "QuoteRequestBody", schema: quoteRequestBodySchema },
  QuoteResponse: { name: "QuoteResponse", schema: quoteResponseSchema },
  TagRequestBody: { name: "TagRequestBody", schema: tagRequestBodySchema },
  TagResponse: { name: "TagResponse", schema: tagResponseSchema },
  TxPlanResponse: { name: "TxPlanResponse", schema: txPlanResponseSchema },
} as const satisfies Record<string, ChannelApiDiscoverySchemaRef>;

function buildEtsRouterExtensions({ config, pathParams }: X402ExtensionContext): ChannelApiX402Extensions {
  const channelRef = pathParams.channelRef ?? config.defaultChannelRef;
  const txPlanEndpoint = buildChannelApiPublicUrl(config, "/channels/{channelRef}/tx-plan", { channelRef });

  return {
    ets: {
      version: 1,
      flow: "router-mediated-settlement",
      routerAddress: config.payTo,
      settlement: {
        chainId: config.chainId,
        network: config.network,
      },
      txPlan: {
        operationId: "channels_channelRef_tx_plan",
        url: txPlanEndpoint,
      },
      routerFlow: {
        routerAddress: config.payTo,
        channelRef,
        channelAddress: "resolved-by-tx-plan",
        txPlanEndpoint,
        payerIntentTemplateSource: "tx-plan",
        payerIntentTemplate: { source: "tx-plan" },
        usdcAddress: "returned-by-tx-plan",
        swapPath: "returned-by-tx-plan",
        swapPathHash: "returned-by-tx-plan",
        usdcMaxIn: "returned-by-tx-plan",
        maxUsdcIn: "returned-by-tx-plan",
        quoteCeiling: "tx-plan returns the request-specific USDC ceiling after quoting",
        gas: {
          payerNeedsNativeGas: true,
          note: "The payer or broadcaster still needs native ETH for gas; ETS x402 discovery does not advertise a paymaster or relay.",
        },
      },
      payerIntentTemplate: "returned-by-tx-plan",
      swapPathHash: "returned-by-tx-plan",
      usdcMaxIn: "returned-by-tx-plan",
    },
  };
}

const routeDefinitions = [
  {
    method: "GET",
    path: "/channels",
    operationId: "channels_list",
    summary: "List registered ETS channels",
    tags: ["Channels"],
    auth: "none",
    responseSchema: schemas.ChannelListResponse,
    x402ResourceOrder: 30,
  },
  {
    method: "GET",
    path: "/channels/{channelRef}/capabilities",
    operationId: "channels_channelRef_capabilities",
    summary: "Read Channel API policy, funding, attribution, and limits",
    tags: ["Channels"],
    auth: "none",
    responseSchema: schemas.ChannelCapabilities,
  },
  {
    method: "POST",
    path: "/channels/{channelRef}/quote",
    operationId: "channels_channelRef_quote",
    summary: "Preview a signed tagging request without submitting it",
    tags: ["Channels"],
    auth: "signed-request",
    requestSchema: schemas.QuoteRequestBody,
    responseSchema: schemas.QuoteResponse,
  },
  {
    method: "POST",
    path: "/channels/{channelRef}/tx-plan",
    operationId: "channels_channelRef_tx_plan",
    summary: "Prepare router-funded execution metadata for a tagging request",
    tags: ["Channels", "Payments"],
    auth: "idempotency-key",
    requestSchema: schemas.QuoteRequestBody,
    responseSchema: schemas.TxPlanResponse,
    x402ResourceOrder: 20,
    x402: {
      payable: true,
      resourceOrder: 20,
      buildExtensions: buildEtsRouterExtensions,
    },
  },
  {
    method: "POST",
    path: "/channels/{channelRef}/tag",
    operationId: "channels_channelRef_tag",
    summary: "Execute a tagging write through this channel",
    tags: ["Channels", "Payments"],
    auth: "idempotency-key",
    requestSchema: schemas.TagRequestBody,
    responseSchema: schemas.TagResponse,
    x402ResourceOrder: 10,
    x402: {
      payable: true,
      resourceOrder: 10,
      buildExtensions: buildEtsRouterExtensions,
    },
  },
  {
    method: "GET",
    path: "/operations/{operationId}",
    operationId: "operations_operationId_get",
    summary: "Recover durable Channel API operation state",
    tags: ["Operations"],
    auth: "none",
    responseSchema: schemas.OperationResponse,
  },
  {
    method: "POST",
    path: "/operations/{operationId}/attest",
    operationId: "operations_operationId_attest",
    summary: "Attest an externally submitted router transaction",
    tags: ["Operations", "Payments"],
    auth: "router-attestation",
    requestSchema: schemas.OperationAttestationRequest,
    responseSchema: schemas.OperationResponse,
  },
] as const satisfies readonly ChannelApiDiscoveryRoute[];

function compareRoutes(left: ChannelApiDiscoveryRoute, right: ChannelApiDiscoveryRoute): number {
  const pathOrder = left.path.localeCompare(right.path);
  if (pathOrder !== 0) return pathOrder;
  return left.method.localeCompare(right.method);
}

function schemaRef(schema: ChannelApiDiscoverySchemaRef): { $ref: string } {
  return { $ref: `#/components/schemas/${schema.name}` };
}

function buildFixedUsdPrice(config: Pick<ChannelApiDiscoveryConfig, "priceUsd">): X402Price {
  return {
    mode: "fixed",
    currency: "USD",
    amount: config.priceUsd,
  };
}

export function getChannelApiDiscoveryRegistry(): ChannelApiDiscoveryRoute[] {
  return [...routeDefinitions].sort(compareRoutes);
}

export function findChannelApiDiscoveryRoute(operationId: string): ChannelApiDiscoveryRoute | undefined {
  return getChannelApiDiscoveryRegistry().find((route) => route.operationId === operationId);
}

export function getRouteX402PaymentMetadata(
  route: ChannelApiDiscoveryRoute,
  config: ChannelApiDiscoveryConfig,
): X402PaymentMetadata | null {
  if (!route.x402) return null;
  return {
    scheme: "exact",
    network: config.network,
    payTo: config.payTo,
    price: buildFixedUsdPrice(config),
  };
}

export function buildWellKnownX402Document(
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): WellKnownX402Document {
  const resources = [...routes]
    .filter((route) => route.x402ResourceOrder !== undefined)
    .sort((left, right) => left.x402ResourceOrder! - right.x402ResourceOrder!)
    .map((route) => {
      const url = buildChannelApiPublicUrl(config, route.path, { channelRef: config.defaultChannelRef });
      return `${route.method} ${url}`;
    });

  return {
    version: 1,
    resources,
    description: config.serviceDescription,
    ownershipProofs: [],
    instructions: config.serviceInstructions,
  };
}

function buildDiscoveryCacheKey(
  kind: DiscoveryCacheKind,
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): string {
  return JSON.stringify({
    kind,
    config: {
      basePath: config.basePath,
      chainId: config.chainId,
      defaultChannelRef: config.defaultChannelRef,
      network: config.network,
      payTo: config.payTo,
      priceUsd: config.priceUsd,
      publicBaseUrl: config.publicBaseUrl,
      serviceDescription: config.serviceDescription,
      serviceInstructions: config.serviceInstructions,
      serviceTitle: config.serviceTitle,
      serviceVersion: config.serviceVersion,
    },
    routes: [...routes].sort(compareRoutes).map((route) => ({
      auth: route.auth,
      method: route.method,
      operationId: route.operationId,
      path: route.path,
      requestSchema: route.requestSchema?.name,
      responseSchema: route.responseSchema.name,
      successStatus: route.successStatus,
      summary: route.summary,
      tags: route.tags,
      x402ResourceOrder: route.x402ResourceOrder,
    })),
  });
}

function getCachedDiscoveryDocument<T>(
  kind: DiscoveryCacheKind,
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
  build: () => T,
): T {
  const key = buildDiscoveryCacheKey(kind, routes, config);
  const cached = discoveryDocumentCache.get(key);
  if (cached) return cached as T;
  const document = build();
  discoveryDocumentCache.set(key, document);
  return document;
}

export function clearChannelApiDiscoveryDocumentCache(): void {
  discoveryDocumentCache.clear();
}

export function getCachedWellKnownX402Document(
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): WellKnownX402Document {
  return getCachedDiscoveryDocument("well-known-x402", routes, config, () =>
    buildWellKnownX402Document(routes, config),
  );
}

export function buildChannelApiOpenApiDocument(
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  const usedSchemas = new Map<string, ChannelApiDiscoverySchemaRef>();
  const tags = new Set<string>();

  for (const route of [...routes].sort(compareRoutes)) {
    for (const tag of route.tags) tags.add(tag);
    usedSchemas.set(route.responseSchema.name, route.responseSchema);
    if (route.requestSchema) usedSchemas.set(route.requestSchema.name, route.requestSchema);

    const operation: Record<string, unknown> = {
      operationId: route.operationId,
      summary: route.summary,
      tags: route.tags,
      responses: {
        [route.successStatus ?? "200"]: {
          description: "Successful response",
          content: {
            "application/json": {
              schema: schemaRef(route.responseSchema),
            },
          },
        },
      },
    };

    if (route.requestSchema) {
      operation.requestBody = {
        required: true,
        content: {
          "application/json": {
            schema: schemaRef(route.requestSchema),
          },
        },
      };
    }

    const payment = getRouteX402PaymentMetadata(route, config);
    if (payment) {
      operation["x-payment-info"] = {
        price: payment.price,
        protocols: [{ x402: { scheme: payment.scheme, network: payment.network, payTo: payment.payTo } }],
      };
      (operation.responses as Record<string, unknown>)["402"] = { description: "Payment Required" };
    }

    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: config.serviceTitle,
      description: config.serviceDescription,
      version: config.serviceVersion,
      "x-guidance": "Resolve a channel through /channels, inspect capabilities, then quote or plan before submitting.",
      guidance: "All write paths are channel-scoped. Do not assume a default channel or a Next.js /api prefix.",
    },
    servers: [{ url: `${config.publicBaseUrl}${config.basePath}` }],
    components: {
      securitySchemes: {
        siwx: { type: "apiKey", in: "header", name: "SIWX-CHALLENGE" },
      },
      schemas: Object.fromEntries(
        [...usedSchemas.values()]
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((schema) => [schema.name, { type: "object", "x-zod-schema": schema.name }]),
      ),
    },
    tags: [...tags].sort().map((name) => ({ name })),
    paths,
  };
}

export function getCachedChannelApiOpenApiDocument(
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): Record<string, unknown> {
  return getCachedDiscoveryDocument("openapi", routes, config, () => buildChannelApiOpenApiDocument(routes, config));
}

export function buildPaymentRequiredResponse(
  route: ChannelApiDiscoveryRoute,
  config: ChannelApiDiscoveryConfig,
  pathParams: Record<string, string>,
): X402PaymentRequiredResponse {
  if (!route.x402) {
    throw new Error(`Route ${route.operationId} is not x402 payable`);
  }

  const payment = getRouteX402PaymentMetadata(route, config);
  if (!payment) {
    throw new Error(`Route ${route.operationId} is missing x402 payment metadata`);
  }

  const extensions = route.x402.buildExtensions({ route, config, pathParams });

  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: buildChannelApiPublicUrl(config, route.path, pathParams),
      description: route.summary,
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: payment.scheme,
        network: payment.network,
        payTo: payment.payTo,
        price: payment.price.amount,
        extensions: {
          "ets-router-flow": extensions.ets.routerFlow,
        },
      },
    ],
    extensions: {},
  };
}

export function buildLlmsTxt(routes: readonly ChannelApiDiscoveryRoute[], config: ChannelApiDiscoveryConfig): string {
  return buildLlmsTxtDocument(routes, config);
}

export function getCachedLlmsTxt(
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): string {
  return getCachedDiscoveryDocument("llms", routes, config, () => buildLlmsTxt(routes, config));
}

export function buildDiscoveryLogContext(
  route: Pick<ChannelApiDiscoveryRoute, "method" | "operationId" | "path">,
  config: Pick<ChannelApiDiscoveryConfig, "chainId" | "network">,
  validationOutcome: ChannelApiDiscoveryValidationOutcome,
): Record<string, string | number> {
  return {
    route: route.path,
    method: route.method,
    operationId: route.operationId,
    network: config.network,
    chainId: config.chainId,
    validationOutcome,
  };
}
