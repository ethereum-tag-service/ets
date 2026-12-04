import type { Hex32, HexAddress } from "./primitives.js";
import type { AuthorizedTagRequest, Delegation, RouterExecutionIntent, TagExecutionPayload } from "./request.js";
import { genericWebTargetMetadataBytes } from "./targetDataFixtures.js";

/**
 * Stability contract for {@link channelApiHashFixtures}.
 *
 * These fixtures pin the canonical hash outputs (`inputsHash`, `requestHash`,
 * `delegationHash`, `routerIntentHash`, `normalizedClientRequestId`) consumed by the
 * Solidity `ChannelApiHashHarness` parity test and by future cross-language SDKs (Rust,
 * Python). Any change to an expected hash MUST be paired with a major version bump of
 * `@ethereum-tag-service/channel-api-types`. Cross-language parity tests pin against
 * this constant so a silent drift breaks the test rather than silently re-aligning.
 *
 * Version 2 (ets-ount.7 cutover): payloads carry the spec-§3.1 target-data
 * envelope on every input and `inputsHash` is the spec-§4.1 wrapped extended
 * encoding; the legacy 3-field payload shape and its hashes were deleted with
 * no compatibility surface. `requestHash` and `routerIntentHash` moved with
 * `inputsHash`; `delegationHash` and `normalizedClientRequestId` are
 * unchanged from version 1.
 */
export const HASH_FIXTURE_VERSION = 2 as const;

export interface ChannelApiHashFixture {
  name: string;
  policyPlugin: HexAddress;
  router: HexAddress;
  payload: TagExecutionPayload;
  request: AuthorizedTagRequest;
  delegation: Delegation;
  routerIntent: RouterExecutionIntent;
  expected: {
    normalizedClientRequestId: Hex32;
    inputsHash: Hex32;
    requestHash: Hex32;
    delegationHash: Hex32;
    routerIntentHash: Hex32;
  };
}

export const channelApiHashFixtures: ChannelApiHashFixture[] = [
  {
    name: "utf8-client-request-id",
    policyPlugin: "0x3333333333333333333333333333333333333333",
    router: "0x4444444444444444444444444444444444444444",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/articles/alpha",
          tagStrings: ["#alpha", "#beta"],
          recordType: "bookmark",
          // ETS Target Metadata v0 observation: the ADR-002 generic-web bytes.
          targetDataVersion: 1,
          targetData: genericWebTargetMetadataBytes,
        },
        {
          targetURI: "ipfs://bafybeigdyrztx/sample.json",
          tagStrings: ["#gamma"],
          recordType: "source",
          // Empty envelope: "this input makes no observation" (spec §7) —
          // still signed into inputsHash.
          targetDataVersion: 0,
          targetData: "0x",
        },
      ],
    },
    request: {
      requestVersion: 1,
      channel: "0x1111111111111111111111111111111111111111",
      action: 0,
      attributionModeClaim: 2,
      tagger: "0x2222222222222222222222222222222222222222",
      inputsHash: "0x7d0edc18190931e33f9a80097e49cc770588245a8a1bc9fa53ec6157a4ab4c8e",
      maxTotalFeeWei: "2500000000000000",
      deadline: 1735689600,
      chainId: 84532,
      clientRequestId: "client-request-001",
      policyRevision: "7",
    },
    delegation: {
      version: 1,
      tagger: "0x2222222222222222222222222222222222222222",
      channel: "0x1111111111111111111111111111111111111111",
      validUntil: 1735689700,
      epoch: "3",
      chainId: 84532,
    },
    routerIntent: {
      version: 1,
      payer: "0x5555555555555555555555555555555555555555",
      channel: "0x1111111111111111111111111111111111111111",
      requestHash: "0xb2397d2dfd60a3d845cb861a5a050ccb0345488ac1717f703373c13226bc5f9f",
      swapPathHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      maxUsdcIn: "15000000",
      policyRevision: "7",
      deadline: 1735689600,
      nonce: "42",
      chainId: 84532,
    },
    expected: {
      normalizedClientRequestId: "0xdeb193fb064d62b90934009a0fcc2125da1b9ee81240f8f5ac5b9f5e634de75a",
      inputsHash: "0x7d0edc18190931e33f9a80097e49cc770588245a8a1bc9fa53ec6157a4ab4c8e",
      requestHash: "0xb2397d2dfd60a3d845cb861a5a050ccb0345488ac1717f703373c13226bc5f9f",
      delegationHash: "0x6b556d34f718a5eebc8687af122c644a01df21679fc1fd908664c817bf71dcf6",
      routerIntentHash: "0xbe59486c66512ba8561065149c55385dfac1a06247d26d0f70ce14b5e6c6cbe5",
    },
  },
  {
    name: "hex32-client-request-id",
    policyPlugin: "0x7777777777777777777777777777777777777777",
    router: "0x8888888888888888888888888888888888888888",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/tags/remove",
          tagStrings: ["#cleanup"],
          recordType: "curation",
          // Unknown nonzero version with opaque bytes: valid envelope whose
          // bytes are opaque to v0 consumers (spec §3.2).
          targetDataVersion: 2,
          targetData: "0xdeadbeef",
        },
      ],
    },
    request: {
      requestVersion: 1,
      channel: "0x6666666666666666666666666666666666666666",
      action: 2,
      attributionModeClaim: 0,
      tagger: "0x9999999999999999999999999999999999999999",
      inputsHash: "0x70c5f730b41c3c3aaf40ff327b62933e8f5b0b48321226b6296d729bc7cdee09",
      maxTotalFeeWei: "0",
      deadline: 1735693200,
      chainId: 8453,
      clientRequestId: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
      policyRevision: "12",
    },
    delegation: {
      version: 1,
      tagger: "0x9999999999999999999999999999999999999999",
      channel: "0x6666666666666666666666666666666666666666",
      validUntil: 1735696800,
      epoch: "19",
      chainId: 8453,
    },
    routerIntent: {
      version: 1,
      payer: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      channel: "0x6666666666666666666666666666666666666666",
      requestHash: "0x9d57192b0e23e30b8f03ee290367b90cd3a22a3620d68fde8b76ebf6ed5bbc9d",
      swapPathHash: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      maxUsdcIn: "0",
      policyRevision: "12",
      deadline: 1735693200,
      nonce: "9001",
      chainId: 8453,
    },
    expected: {
      normalizedClientRequestId: "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
      inputsHash: "0x70c5f730b41c3c3aaf40ff327b62933e8f5b0b48321226b6296d729bc7cdee09",
      requestHash: "0x9d57192b0e23e30b8f03ee290367b90cd3a22a3620d68fde8b76ebf6ed5bbc9d",
      delegationHash: "0x58f2b21ee79b1a5df6c8b5f24ce87ff54c1b2a772e7ad936efa9dbffa4abd764",
      routerIntentHash: "0x5c46ef2b31f076b9002e5fa48bf5a0a7e979720940d855fb6752f626b2ba0027",
    },
  },
];
