import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { CHANNEL_API_SENSITIVE_LOG_KEYS, createChannelApiLogger } from "./logger.js";

async function waitForStreamFlush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

test("logger removes sensitive fields at multiple nesting levels", async () => {
  const output = new PassThrough();
  let rendered = "";
  output.on("data", (chunk) => {
    rendered += chunk.toString("utf8");
  });

  const logger = createChannelApiLogger({ destination: output, level: "info" });
  logger.info(
    {
      requestId: "req-1",
      signature: "0xdeadbeef",
      nested: {
        requestSignature: "0xaaaa",
        payload: {
          delegationSignature: "0xbbbb",
          authBundle: {
            payerSignature: "0xcccc",
          },
          metadata: {
            raw_body: "raw request payload",
          },
        },
      },
      delegation: {
        eip3009: "opaque",
      },
      headers: {
        authorization: "Bearer secret",
        "payment-authorization": "signed-payment-secret",
        "x-payment": "opaque-x402-proof",
        "x-payment-signature": "0xpayment",
      },
    },
    "log message",
  );

  await waitForStreamFlush();

  assert.match(rendered, /log message/);
  for (const key of CHANNEL_API_SENSITIVE_LOG_KEYS) {
    assert.equal(rendered.includes(key), false, `expected ${key} to be removed from the log line`);
  }
  assert.equal(rendered.includes("0xdeadbeef"), false);
  assert.equal(rendered.includes("raw request payload"), false);
  assert.equal(rendered.includes("opaque-x402-proof"), false);
  assert.equal(rendered.includes("signed-payment-secret"), false);
});
