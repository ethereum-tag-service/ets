import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolveChannelApiDiscoveryConfig } from "./config.js";
import {
  CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL,
  buildChannelApiOpenApiDocument,
  buildDiscoveryLogContext,
  buildLlmsTxt,
  buildPaymentRequiredResponse,
  buildWellKnownX402Document,
  clearChannelApiDiscoveryDocumentCache,
  findChannelApiDiscoveryRoute,
  getCachedChannelApiOpenApiDocument,
  getCachedLlmsTxt,
  getCachedWellKnownX402Document,
  getChannelApiDiscoveryRegistry,
  getRouteX402PaymentMetadata,
} from "./registry.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";

function createDiscoveryConfig(chainId = 8453, basePath?: string) {
  return resolveChannelApiDiscoveryConfig({
    chainId,
    payTo: PAY_TO,
    publicBaseUrl: "https://api.example.com",
    basePath,
  });
}

test("registry declares canonical Channel API routes with shared schemas and x402 metadata", () => {
  const routes = getChannelApiDiscoveryRegistry();
  const operationIds = routes.map((route) => route.operationId);

  assert.deepEqual(operationIds, [
    "channels_list",
    "channels_channelRef_capabilities",
    "channels_channelRef_quote",
    "channels_channelRef_tag",
    "channels_channelRef_tx_plan",
    "operations_operationId_get",
    "operations_operationId_attest",
  ]);

  const tagRoute = findChannelApiDiscoveryRoute("channels_channelRef_tag");
  assert.ok(tagRoute);
  assert.equal(tagRoute.method, "POST");
  assert.equal(tagRoute.path, "/channels/{channelRef}/tag");
  assert.equal(tagRoute.auth, "idempotency-key");
  assert.equal(tagRoute.requestSchema?.name, "TagRequestBody");
  assert.equal(tagRoute.responseSchema.name, "TagResponse");

  const payment = getRouteX402PaymentMetadata(tagRoute, createDiscoveryConfig());
  assert.deepEqual(payment, {
    scheme: "exact",
    network: "base",
    payTo: PAY_TO,
    price: {
      mode: "fixed",
      currency: "USD",
      amount: "0.02",
    },
  });
});

test("builders emit canonical x402 discovery shapes without a default Next.js api prefix", () => {
  const canonical = readFileSync(new URL("./__fixtures__/x402-canonical-shapes.md", import.meta.url), "utf8");
  assert.match(canonical, /"openapi": "3\.1\.0"/);
  assert.match(canonical, /"x-payment-info"/);
  assert.match(canonical, /"version": 1/);
  assert.match(canonical, /"x402Version": 2/);

  const routes = getChannelApiDiscoveryRegistry();
  const config = createDiscoveryConfig();
  const openapi = buildChannelApiOpenApiDocument(routes, config) as any;
  const wellKnown = buildWellKnownX402Document(routes, config);
  const llms = buildLlmsTxt(routes, config);
  const tagRoute = findChannelApiDiscoveryRoute("channels_channelRef_tag");
  assert.ok(tagRoute);
  const paymentRequired = buildPaymentRequiredResponse(tagRoute, config, { channelRef: "ETSChannel" });
  assert.equal(CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL, "no-store");

  assert.equal(openapi.openapi, "3.1.0");
  assert.deepEqual(openapi.components.securitySchemes.siwx, {
    type: "apiKey",
    in: "header",
    name: "SIWX-CHALLENGE",
  });
  assert.equal(openapi.paths["/channels/{channelRef}/tag"].post.operationId, "channels_channelRef_tag");
  assert.deepEqual(openapi.paths["/channels/{channelRef}/tag"].post["x-payment-info"].price, {
    mode: "fixed",
    currency: "USD",
    amount: "0.02",
  });
  assert.deepEqual(openapi.paths["/channels/{channelRef}/tag"].post["x-payment-info"].protocols, [
    { x402: { scheme: "exact", network: "base", payTo: PAY_TO } },
  ]);
  assert.deepEqual(wellKnown.resources, [
    "POST https://api.example.com/channels/ETSChannel/tag",
    "POST https://api.example.com/channels/ETSChannel/tx-plan",
    "GET https://api.example.com/channels",
  ]);
  assert.equal(wellKnown.description, config.serviceDescription);
  assert.equal(wellKnown.instructions, config.serviceInstructions);
  assert.match(wellKnown.instructions, /\/openapi\.json/);
  assert.match(wellKnown.instructions, /\/channels/);
  assert.match(wellKnown.instructions, /POST \/channels\/\{channelRef\}\/tx-plan/);
  assert.match(wellKnown.instructions, /POST \/channels\/\{channelRef\}\/tag/);
  assert.ok(wellKnown.resources.every((resource) => !resource.includes("/api/")));
  assert.match(llms, /^# ETS Channel API/);
  assert.match(llms, /OpenAPI JSON: https:\/\/api\.example\.com\/openapi\.json/);
  assert.match(llms, /x402 discovery: https:\/\/api\.example\.com\/\.well-known\/x402/);
  assert.match(llms, /\| POST \| `\/channels\/\{channelRef\}\/tag` \| Execute a tagging write through this channel/);
  assert.match(llms, /\$0\.02 USD via x402 exact on base; payTo `0x2222222222222222222222222222222222222222`/);
  assert.match(llms, /router-mediated/);
  assert.match(llms, /`swapPath`/);
  assert.match(llms, /No MPP or Tempo resources are emitted in v1/);

  assert.deepEqual(
    {
      x402Version: paymentRequired.x402Version,
      error: paymentRequired.error,
      resource: paymentRequired.resource,
      accepts: paymentRequired.accepts,
    },
    {
      x402Version: 2,
      error: "Payment required",
      resource: {
        url: "https://api.example.com/channels/ETSChannel/tag",
        description: "Execute a tagging write through this channel",
        mimeType: "application/json",
      },
      accepts: [
        {
          scheme: "exact",
          network: "base",
          payTo: PAY_TO,
          price: "0.02",
          extensions: {
            "ets-router-flow": {
              routerAddress: PAY_TO,
              channelRef: "ETSChannel",
              channelAddress: "resolved-by-tx-plan",
              txPlanEndpoint: "https://api.example.com/channels/ETSChannel/tx-plan",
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
          },
        },
      ],
    },
  );
  assert.deepEqual(paymentRequired.extensions, {});
});

test("discovery document cache is deterministic and invalidated explicitly", () => {
  clearChannelApiDiscoveryDocumentCache();
  const routes = getChannelApiDiscoveryRegistry();
  const config = createDiscoveryConfig();

  const openapi = getCachedChannelApiOpenApiDocument(routes, config);
  assert.equal(getCachedChannelApiOpenApiDocument(routes, config), openapi);

  const wellKnown = getCachedWellKnownX402Document(routes, config);
  assert.equal(getCachedWellKnownX402Document(routes, config), wellKnown);

  const llms = getCachedLlmsTxt(routes, config);
  assert.equal(getCachedLlmsTxt(routes, config), llms);

  const withBasePath = createDiscoveryConfig(8453, "/api");
  assert.notEqual(getCachedChannelApiOpenApiDocument(routes, withBasePath), openapi);

  clearChannelApiDiscoveryDocumentCache();
  assert.notEqual(getCachedChannelApiOpenApiDocument(routes, config), openapi);
});

test("well-known description and instructions are configurable", () => {
  const routes = getChannelApiDiscoveryRegistry();
  const config = resolveChannelApiDiscoveryConfig({
    chainId: 8453,
    payTo: PAY_TO,
    publicBaseUrl: "https://api.example.com",
    serviceDescription: "Custom ETS discovery description",
    serviceInstructions: "Custom discovery instructions",
  });

  const wellKnown = buildWellKnownX402Document(routes, config);

  assert.equal(wellKnown.description, "Custom ETS discovery description");
  assert.equal(wellKnown.instructions, "Custom discovery instructions");
});

test("network mapping is limited to x402 v1 Base networks", () => {
  const mainnet = createDiscoveryConfig(8453);
  const sepolia = createDiscoveryConfig(84532);
  assert.equal(mainnet.network, "base");
  assert.equal(sepolia.network, "base-sepolia");
  assert.throws(() => createDiscoveryConfig(31337), /Unsupported x402 network/);

  const routes = getChannelApiDiscoveryRegistry();
  const machineOutput = JSON.stringify({
    openapi: buildChannelApiOpenApiDocument(routes, sepolia),
    wellKnown: buildWellKnownX402Document(routes, sepolia),
  }).toLowerCase();
  const llms = buildLlmsTxt(routes, sepolia);
  assert.equal(machineOutput.includes("tempo"), false);
  assert.equal(machineOutput.includes("mpp"), false);
  assert.equal(machineOutput.includes("base-sepolia"), true);
  assert.match(llms, /No MPP or Tempo resources are emitted in v1/);
});

test("public URL builder only includes an api prefix when the configured base path asks for it", () => {
  const routes = getChannelApiDiscoveryRegistry();
  const config = createDiscoveryConfig(8453, "/api");
  const wellKnown = buildWellKnownX402Document(routes, config);

  assert.deepEqual(wellKnown.resources, [
    "POST https://api.example.com/api/channels/ETSChannel/tag",
    "POST https://api.example.com/api/channels/ETSChannel/tx-plan",
    "GET https://api.example.com/api/channels",
  ]);
});

test("discovery builders are pure and structured log context does not expose secrets", () => {
  const routes = getChannelApiDiscoveryRegistry();
  const config = createDiscoveryConfig(8453);
  const tagRoute = findChannelApiDiscoveryRoute("channels_channelRef_tag");
  assert.ok(tagRoute);

  buildChannelApiOpenApiDocument(routes, config);
  buildWellKnownX402Document(routes, config);
  const llms = buildLlmsTxt(routes, config);
  buildPaymentRequiredResponse(tagRoute, config, { channelRef: "ETSChannel" });

  const serializedLlms = llms.toLowerCase();
  for (const forbidden of ["payment-authorization", "private key", "raw request", "secret", "signature"]) {
    assert.equal(serializedLlms.includes(forbidden), false);
  }

  const logContext = buildDiscoveryLogContext(tagRoute, config, "ok");
  assert.deepEqual(logContext, {
    route: "/channels/{channelRef}/tag",
    method: "POST",
    operationId: "channels_channelRef_tag",
    network: "base",
    chainId: 8453,
    validationOutcome: "ok",
  });

  const serializedLogContext = JSON.stringify(logContext).toLowerCase();
  for (const forbidden of ["signature", "authorization", "private", "rawrequest", "body"]) {
    assert.equal(serializedLogContext.includes(forbidden), false);
  }
});
