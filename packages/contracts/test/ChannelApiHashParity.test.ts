import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  channelApiHashFixtures,
  extendedInputsHashFixtures,
  hashAuthorizedTagRequest,
  hashDelegation,
  hashExtendedTagExecutionPayload,
  hashRouterExecutionIntent,
  hashTargetData,
  normalizeClientRequestId,
} from "@ethereum-tag-service/channel-api-types";
import { network } from "hardhat";

function toSolidityRequest(fixture: (typeof channelApiHashFixtures)[number]) {
  return {
    requestVersion: fixture.request.requestVersion,
    channel: fixture.request.channel,
    action: fixture.request.action,
    attributionModeClaim: fixture.request.attributionModeClaim,
    tagger: fixture.request.tagger,
    inputsHash: fixture.request.inputsHash,
    maxTotalFeeWei: BigInt(fixture.request.maxTotalFeeWei),
    deadline: BigInt(fixture.request.deadline),
    chainId: BigInt(fixture.request.chainId),
    clientRequestId: normalizeClientRequestId(fixture.request.clientRequestId),
    policyRevision: BigInt(fixture.request.policyRevision),
  };
}

function toSolidityDelegation(fixture: (typeof channelApiHashFixtures)[number]) {
  return {
    version: fixture.delegation.version,
    tagger: fixture.delegation.tagger,
    channel: fixture.delegation.channel,
    validUntil: BigInt(fixture.delegation.validUntil),
    epoch: BigInt(fixture.delegation.epoch),
    chainId: BigInt(fixture.delegation.chainId),
  };
}

function toSolidityRouterIntent(fixture: (typeof channelApiHashFixtures)[number]) {
  return {
    version: fixture.routerIntent.version,
    payer: fixture.routerIntent.payer,
    channel: fixture.routerIntent.channel,
    requestHash: fixture.routerIntent.requestHash,
    swapPathHash: fixture.routerIntent.swapPathHash,
    maxUsdcIn: BigInt(fixture.routerIntent.maxUsdcIn),
    policyRevision: BigInt(fixture.routerIntent.policyRevision),
    deadline: BigInt(fixture.routerIntent.deadline),
    nonce: BigInt(fixture.routerIntent.nonce),
    chainId: BigInt(fixture.routerIntent.chainId),
  };
}

describe("Channel API hash parity", async () => {
  const ctx = await network.connect();
  const { networkHelpers, viem } = ctx;

  async function deployHashHarnessFixture() {
    return {
      harness: await viem.deployContract("ChannelApiHashHarness", []),
    };
  }

  const { harness } = await networkHelpers.loadFixture(deployHashHarnessFixture);

  it("matches the shared fixtures in Solidity", async () => {
    for (const fixture of channelApiHashFixtures) {
      assert.equal(await harness.read.hashExtendedTagExecutionPayload([fixture.payload]), fixture.expected.inputsHash);
      assert.equal(
        await harness.read.hashAuthorizedTagRequest([toSolidityRequest(fixture)]),
        fixture.expected.requestHash,
      );
      assert.equal(
        await harness.read.hashDelegation([fixture.policyPlugin, toSolidityDelegation(fixture)]),
        fixture.expected.delegationHash,
      );
      assert.equal(
        await harness.read.hashRouterExecutionIntent([fixture.router, toSolidityRouterIntent(fixture)]),
        fixture.expected.routerIntentHash,
      );
    }
  });

  it("hashes case variants and unicode-normalization variants identically in TS and Solidity", async () => {
    const baseTargetURI = "https://example.com/post/42";
    const baseRecordType = "default";

    // Use explicit \u escapes for unicode forms so the source file's own
    // normalization can't collapse precomposed vs decomposed variants.
    const cafeNFC = "#café"; // é as a single precomposed code point.
    const cafeNFD = "#café"; // 'e' + combining acute accent.
    assert.notEqual(cafeNFC, cafeNFD, "NFC and NFD forms must be distinct strings");

    // Each entry intentionally produces a *different* hash (no canonicalization
    // happens at the channel-api hash layer) — but TS and Solidity must always
    // agree byte-for-byte for the same input.
    const tagVariants: Array<readonly [string, readonly string[]]> = [
      ["lower-case", ["#ets"]],
      ["upper-case", ["#ETS"]],
      ["mixed-case", ["#EtS"]],
      ["nfc-precomposed", [cafeNFC]],
      ["nfd-decomposed", [cafeNFD]],
      // Trailing whitespace must NOT collapse into the same bytes as the trimmed form.
      ["no-trailing-space", ["#trim"]],
      ["trailing-space", ["#trim "]],
      // Multi-tag, mixed cases / forms in one record.
      ["multi-mixed", ["#ETS", cafeNFC, "#trim "]],
    ] as const;

    const computedHashes = new Set<string>();

    for (const [label, tagStrings] of tagVariants) {
      const payload = {
        inputs: [
          {
            targetURI: baseTargetURI,
            tagStrings: [...tagStrings],
            recordType: baseRecordType,
            targetDataVersion: 0,
            targetData: "0x" as const,
          },
        ],
      };
      const tsInputsHash = hashExtendedTagExecutionPayload(payload);
      const solInputsHash = await harness.read.hashExtendedTagExecutionPayload([payload]);
      assert.equal(solInputsHash, tsInputsHash, `inputsHash mismatch for ${label}`);

      const tsRequest = {
        ...channelApiHashFixtures[0].request,
        inputsHash: tsInputsHash,
      };
      const tsRequestHash = hashAuthorizedTagRequest(tsRequest);
      const solRequestHash = await harness.read.hashAuthorizedTagRequest([
        {
          ...toSolidityRequest(channelApiHashFixtures[0]),
          inputsHash: tsInputsHash,
        },
      ]);
      assert.equal(solRequestHash, tsRequestHash, `requestHash mismatch for ${label}`);

      computedHashes.add(tsInputsHash);
    }

    // Sanity-check: case / unicode / whitespace variants must produce distinct
    // inputsHashes — there is no implicit normalization that collapses them.
    assert.equal(
      computedHashes.size,
      tagVariants.length,
      "case / unicode / whitespace variants must produce distinct inputsHashes",
    );
  });

  it("matches the extended target-data fixtures in Solidity", async () => {
    // Pins the spec-§4.1 wrapped inputsHash encoding and the exact-byte
    // targetDataHash for the extended input shape, including the
    // empty-envelope and max-size cases.
    for (const fixture of extendedInputsHashFixtures) {
      assert.equal(
        await harness.read.hashExtendedTagExecutionPayload([fixture.payload]),
        fixture.expected.inputsHash,
        `Solidity inputsHash mismatch for ${fixture.name}`,
      );
      assert.equal(
        hashExtendedTagExecutionPayload(fixture.payload),
        fixture.expected.inputsHash,
        `TypeScript inputsHash mismatch for ${fixture.name}`,
      );
      for (const [index, input] of fixture.payload.inputs.entries()) {
        const expected = fixture.expected.targetDataHashes[index];
        assert.equal(
          await harness.read.hashTargetData([input.targetData]),
          expected,
          `Solidity targetDataHash mismatch for ${fixture.name}[${index}]`,
        );
        assert.equal(hashTargetData(input.targetData), expected);
      }
    }
  });

  it("stays in lockstep with the TypeScript helpers for tampered extended envelopes", async () => {
    const fixture = extendedInputsHashFixtures.find((entry) => entry.name === "metadata-v0-generic-web");
    assert.ok(fixture);
    const tampered = {
      inputs: fixture.payload.inputs.map((input) => ({
        ...input,
        targetDataVersion: 2,
      })),
    };

    const tsHash = hashExtendedTagExecutionPayload(tampered);
    assert.notEqual(tsHash, fixture.expected.inputsHash);
    assert.equal(await harness.read.hashExtendedTagExecutionPayload([tampered]), tsHash);
  });

  it("stays in lockstep with the TypeScript helpers for tampered data", async () => {
    const fixture = channelApiHashFixtures[0];
    const tamperedPayload = {
      inputs: [...fixture.payload.inputs].reverse(),
    };
    const tamperedRequest = {
      ...fixture.request,
      maxTotalFeeWei: (BigInt(fixture.request.maxTotalFeeWei) + 1n).toString(),
    };
    const tamperedDelegation = {
      ...fixture.delegation,
      validUntil: fixture.delegation.validUntil + 1,
    };
    const tamperedRouterIntent = {
      ...fixture.routerIntent,
      maxUsdcIn: (BigInt(fixture.routerIntent.maxUsdcIn) + 1n).toString(),
    };

    assert.equal(
      await harness.read.hashExtendedTagExecutionPayload([tamperedPayload]),
      hashExtendedTagExecutionPayload(tamperedPayload),
    );
    assert.equal(
      await harness.read.hashAuthorizedTagRequest([
        {
          ...toSolidityRequest(fixture),
          maxTotalFeeWei: BigInt(tamperedRequest.maxTotalFeeWei),
        },
      ]),
      hashAuthorizedTagRequest(tamperedRequest),
    );
    assert.equal(
      await harness.read.hashDelegation([
        fixture.policyPlugin,
        {
          ...toSolidityDelegation(fixture),
          validUntil: BigInt(tamperedDelegation.validUntil),
        },
      ]),
      hashDelegation(fixture.policyPlugin, tamperedDelegation),
    );
    assert.equal(
      await harness.read.hashRouterExecutionIntent([
        fixture.router,
        {
          ...toSolidityRouterIntent(fixture),
          maxUsdcIn: BigInt(tamperedRouterIntent.maxUsdcIn),
        },
      ]),
      hashRouterExecutionIntent(fixture.router, tamperedRouterIntent),
    );
  });
});
