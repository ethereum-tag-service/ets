import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { resolveChannelApiDiscoveryConfig } from "./config.js";
import { buildPaymentRequiredResponse, findChannelApiDiscoveryRoute } from "./registry.js";
import {
  X402_PAYMENT_REQUIRED_HEADER_NAME,
  X402_PAYMENT_REQUIRED_STATUS_CODE,
  decodePaymentRequiredHeader,
  encodePaymentRequiredHeader,
  shouldEmitTagPaymentRequiredResponse,
} from "./x402-response.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";

test("x402 payment-required helper encodes canonical header/body parity", () => {
  const tagRoute = findChannelApiDiscoveryRoute("channels_channelRef_tag");
  assert.ok(tagRoute);
  const paymentRequired = buildPaymentRequiredResponse(
    tagRoute,
    resolveChannelApiDiscoveryConfig({
      chainId: 8453,
      payTo: PAY_TO,
      publicBaseUrl: "https://api.example.com",
    }),
    { channelRef: "MainnetChannel" },
  );

  const encoded = encodePaymentRequiredHeader(paymentRequired);

  assert.equal(X402_PAYMENT_REQUIRED_HEADER_NAME, "PAYMENT-REQUIRED");
  assert.equal(X402_PAYMENT_REQUIRED_STATUS_CODE, 402);
  assert.equal(encoded, Buffer.from(JSON.stringify(paymentRequired), "utf8").toString("base64"));
  assert.deepEqual(decodePaymentRequiredHeader(encoded), paymentRequired);
  assert.equal(paymentRequired.accepts[0]?.network, "base");
  assert.equal(
    paymentRequired.accepts[0]?.extensions?.["ets-router-flow"].txPlanEndpoint,
    "https://api.example.com/channels/MainnetChannel/tx-plan",
  );
});

test("tag cold-probe detection does not intercept sponsored or supplied-payment requests", () => {
  assert.equal(shouldEmitTagPaymentRequiredResponse(undefined, {}), true);
  assert.equal(shouldEmitTagPaymentRequiredResponse({}, {}), true);
  assert.equal(shouldEmitTagPaymentRequiredResponse({ auth: { requestSignature: "0x1234" } }, {}), false);
  assert.equal(shouldEmitTagPaymentRequiredResponse({}, { payment: "opaque-x402-payload" }), false);
  assert.equal(shouldEmitTagPaymentRequiredResponse({ routerFunding: { supplied: true } }, {}), false);
});
