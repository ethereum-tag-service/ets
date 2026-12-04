import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  channelApiHashFixtures,
  hashAuthorizedTagRequest,
  hashDelegation,
  hashExtendedTagExecutionPayload,
  hashRouterExecutionIntent,
  normalizeClientRequestId,
} from "@ethereum-tag-service/channel-api-types";

describe("Channel API hashing fixtures", () => {
  it("matches the locked fixture hashes", () => {
    for (const fixture of channelApiHashFixtures) {
      assert.equal(
        normalizeClientRequestId(fixture.request.clientRequestId),
        fixture.expected.normalizedClientRequestId,
      );
      assert.equal(hashExtendedTagExecutionPayload(fixture.payload), fixture.expected.inputsHash);
      assert.equal(hashAuthorizedTagRequest(fixture.request), fixture.expected.requestHash);
      assert.equal(hashDelegation(fixture.policyPlugin, fixture.delegation), fixture.expected.delegationHash);
      assert.equal(hashRouterExecutionIntent(fixture.router, fixture.routerIntent), fixture.expected.routerIntentHash);
    }
  });

  it("binds payload ordering exactly as supplied", () => {
    const fixture = channelApiHashFixtures[0];
    const reversedTags = {
      inputs: [
        {
          ...fixture.payload.inputs[0],
          tagStrings: [...fixture.payload.inputs[0].tagStrings].reverse(),
        },
        ...fixture.payload.inputs.slice(1),
      ],
    };
    const reversedInputs = {
      inputs: [...fixture.payload.inputs].reverse(),
    };

    assert.notEqual(hashExtendedTagExecutionPayload(reversedTags), fixture.expected.inputsHash);
    assert.notEqual(hashExtendedTagExecutionPayload(reversedInputs), fixture.expected.inputsHash);
  });

  it("changes every bound hash when tamper-sensitive fields move", () => {
    const fixture = channelApiHashFixtures[0];

    assert.notEqual(
      hashAuthorizedTagRequest({
        ...fixture.request,
        policyRevision: (BigInt(fixture.request.policyRevision) + 1n).toString(),
      }),
      fixture.expected.requestHash,
    );
    assert.notEqual(
      hashDelegation(fixture.policyPlugin, {
        ...fixture.delegation,
        epoch: (BigInt(fixture.delegation.epoch) + 1n).toString(),
      }),
      fixture.expected.delegationHash,
    );
    assert.notEqual(
      hashRouterExecutionIntent(fixture.router, {
        ...fixture.routerIntent,
        nonce: (BigInt(fixture.routerIntent.nonce) + 1n).toString(),
      }),
      fixture.expected.routerIntentHash,
    );
  });

  it("rejects malformed payloads and out-of-range uint64 values", () => {
    const fixture = channelApiHashFixtures[0];

    assert.throws(() =>
      hashExtendedTagExecutionPayload({
        inputs: [
          {
            targetURI: "",
            tagStrings: ["#alpha"],
            recordType: "bookmark",
            targetDataVersion: 0,
            targetData: "0x",
          },
        ],
      }),
    );
    assert.throws(
      () =>
        hashAuthorizedTagRequest({
          ...fixture.request,
          policyRevision: (1n << 64n).toString(),
        }),
      /uint64/,
    );
  });
});
