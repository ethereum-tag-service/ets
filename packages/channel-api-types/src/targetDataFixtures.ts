import { type Hex, stringToHex } from "viem";
import { type TargetDataClassification, type TargetMetadataV0, encodeTargetMetadataV0 } from "./metadataV0.js";
import type { Hex32 } from "./primitives.js";
import type { ExtendedTagExecutionPayload, TargetDataViolation } from "./targetData.js";

/**
 * Pinned fixtures for the extended target-data surface: the spec-§4.1 wrapped
 * `inputsHash` encoding, exact-byte `targetDataHash` values, and the ADR-002
 * required metadata/classification rows. Consumed by this package's tests, the
 * Solidity `ChannelApiHashHarness` parity test, Data API indexer tests
 * (`ets-ount.8`), and contract tests (`ets-ount.5`). Any change to a pinned
 * byte string or hash is a breaking change to the frozen encoding — pair it
 * with a `TARGET_DATA_FIXTURE_VERSION` bump and treat it as intentional.
 *
 * Version 2 appends the two serde-parity classification rows
 * (`number-outside-f64-range`, `nesting-depth-over-128`); every version-1 row
 * is byte-identical.
 */
export const TARGET_DATA_FIXTURE_VERSION = 2 as const;

/** ADR-002 "Generic web target" example, in the shared compact encoding. */
export const genericWebTargetMetadata: TargetMetadataV0 = {
  contentDigest: "zQmQ6nLJvn3V8zWiMQaK8edUz5F6u5RUziytwr5ZZe8yXke",
  contentType: "text/html",
  description: "A protocol for attributable, onchain tagging.",
  image: "ipfs://bafybeigdyrztx/example.png",
  language: "en",
  publishedAt: "2026-10-23T05:30:00Z",
  semanticType: "https://schema.org/Article",
  title: "Ethereum Tag Service",
};

/** Exact compact bytes of {@link genericWebTargetMetadata} (327 bytes). */
export const genericWebTargetMetadataBytes: Hex =
  "0x7b22636f6e74656e74446967657374223a227a516d51366e4c4a766e3356387a57694d51614b386564557a354636753552557a6979747772355a5a653879586b65222c22636f6e74656e7454797065223a22746578742f68746d6c222c226465736372697074696f6e223a22412070726f746f636f6c20666f7220617474726962757461626c652c206f6e636861696e2074616767696e672e222c22696d616765223a22697066733a2f2f62616679626569676479727a74782f6578616d706c652e706e67222c226c616e6775616765223a22656e222c227075626c69736865644174223a22323032362d31302d32335430353a33303a30305a222c2273656d616e74696354797065223a2268747470733a2f2f736368656d612e6f72672f41727469636c65222c227469746c65223a22457468657265756d205461672053657276696365227d";

/** ADR-002 "A2A agent target" example with an unknown extension vocabulary. */
export const a2aAgentTargetMetadata: TargetMetadataV0 = {
  contentDigest: "zQmbvDq11QZAJfa3JMsTp92LNgHXr1jexaUNd69YiCVjmXG",
  contentType: "application/json",
  description: "An agent that researches markets and returns cited summaries.",
  extensions: {
    "https://agent.example/schemas/ets-capabilities/v1": {
      capabilities: ["market-research", "summarization"],
      operator: "did:web:agent.example",
    },
  },
  semanticType: "https://schema.org/SoftwareApplication",
  title: "Market Research Agent",
};

/** Exact compact bytes of {@link a2aAgentTargetMetadata} (421 bytes). */
export const a2aAgentTargetMetadataBytes: Hex =
  "0x7b22636f6e74656e74446967657374223a227a516d627644713131515a414a6661334a4d73547039324c4e67485872316a657861554e643639596943566a6d5847222c22636f6e74656e7454797065223a226170706c69636174696f6e2f6a736f6e222c226465736372697074696f6e223a22416e206167656e7420746861742072657365617263686573206d61726b65747320616e642072657475726e732063697465642073756d6d61726965732e222c22657874656e73696f6e73223a7b2268747470733a2f2f6167656e742e6578616d706c652f736368656d61732f6574732d6361706162696c69746965732f7631223a7b226361706162696c6974696573223a5b226d61726b65742d7265736561726368222c2273756d6d6172697a6174696f6e225d2c226f70657261746f72223a226469643a7765623a6167656e742e6578616d706c65227d7d2c2273656d616e74696354797065223a2268747470733a2f2f736368656d612e6f72672f536f6674776172654170706c69636174696f6e222c227469746c65223a224d61726b6574205265736561726368204167656e74227d";

/**
 * ADR-002 Unicode fixture: title `東京 🛰️`, description `café` (NFC),
 * written as explicit escapes so source-file normalization cannot collapse
 * them. UTF-8 preserved exactly; no normalization at any layer.
 */
export const unicodeTargetMetadata: TargetMetadataV0 = {
  description: "café",
  title: "東京 \u{1F6F0}️",
};

/** Exact compact bytes of {@link unicodeTargetMetadata} (48 bytes). */
export const unicodeTargetMetadataBytes: Hex =
  "0x7b226465736372697074696f6e223a22636166c3a9222c227469746c65223a22e69db1e4baac20f09f9bb0efb88f227d";

/**
 * Valid v0 metadata padded through an extension value to exactly 2,048 bytes —
 * the per-input consensus cap. Deterministic; the pinned hashes below catch
 * encoder drift.
 */
export const maxSizeTargetMetadataBytes: Hex = encodeTargetMetadataV0({
  title: "Max-size observation",
  extensions: { "https://ets.xyz/fixtures/pad/v1": { pad: "a".repeat(1956) } },
});

/**
 * serde-parity rows (fixture version 2): JavaScript's `JSON.parse` accepts
 * both of these while graph-node's serde-based JSON parser rejects them, so
 * ADR-002 defines both as invalid v0 (`metadataV0.ts` module docstring) and
 * every layer classifies them `malformed`.
 */
export const numberOutsideF64RangeBytes: Hex = stringToHex(
  '{"extensions":{"https://agent.example/schemas/v1":{"n":1e999}}}',
);

/** 127 nested arrays inside the two wrapping objects: depth 129 > 128. */
export const nestingDepthOver128Bytes: Hex = stringToHex(
  `{"extensions":{"https://agent.example/schemas/v1":${"[".repeat(127)}${"]".repeat(127)}}}`,
);

export interface ExtendedInputsHashFixture {
  name: string;
  payload: ExtendedTagExecutionPayload;
  expected: {
    /** keccak256 of the spec-§4.1 wrapped encoding of `payload`. */
    inputsHash: Hex32;
    /** keccak256 of each input's exact `targetData` bytes (spec §5.1). */
    targetDataHashes: Hex32[];
  };
}

const KECCAK_EMPTY: Hex32 = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
const GENERIC_WEB_HASH: Hex32 = "0xc584e70f0cbbb800de7b42517de0c92b0bb87f1c972fad78814e98afc709b315";
const MAX_SIZE_HASH: Hex32 = "0x4254fc0f47e53e28aae0508d8e5c75d92408f4dbbd4da08cf252968737598a82";

/**
 * Parity fixtures for the extended `inputsHash`: TypeScript and the Solidity
 * `ChannelApiHashHarness` must both produce these exact hashes, pinning the
 * single-outer-tuple wrapped form the spec mandates (§4.1) — including
 * version-0 (empty) envelopes, which are always encoded (§7).
 */
export const extendedInputsHashFixtures: ExtendedInputsHashFixture[] = [
  {
    name: "empty-envelopes",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/articles/alpha",
          tagStrings: ["#alpha", "#beta"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x",
        },
        {
          targetURI: "ipfs://bafybeigdyrztx/sample.json",
          tagStrings: ["#gamma"],
          recordType: "source",
          targetDataVersion: 0,
          targetData: "0x",
        },
      ],
    },
    expected: {
      inputsHash: "0xdc4c5ffc31684a08d4cf63758cdc917b058e503d14e8a5e6880ef865186c1663",
      targetDataHashes: [KECCAK_EMPTY, KECCAK_EMPTY],
    },
  },
  {
    name: "metadata-v0-generic-web",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/articles/alpha",
          tagStrings: ["#alpha"],
          recordType: "bookmark",
          targetDataVersion: 1,
          targetData: genericWebTargetMetadataBytes,
        },
      ],
    },
    expected: {
      inputsHash: "0xaa47a7c981b3381e8d2215661f0617bf38c9e5e4ef3963f8ee22e42feda18402",
      targetDataHashes: [GENERIC_WEB_HASH],
    },
  },
  {
    name: "metadata-v0-a2a-agent",
    payload: {
      inputs: [
        {
          targetURI: "https://agent.example/.well-known/agent.json",
          tagStrings: ["#agent"],
          recordType: "registration",
          targetDataVersion: 1,
          targetData: a2aAgentTargetMetadataBytes,
        },
      ],
    },
    expected: {
      inputsHash: "0x544b8c5a2e5542172f84cf7ba062d03f3fe28e2fb24fbe5aa634311d2bf37f9b",
      targetDataHashes: ["0x0c710245e84cf9467d276028c324ab0a61c79ab33a58ed7993d6c2f8e2214c99"],
    },
  },
  {
    name: "unicode-exact-bytes",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/articles/unicode",
          tagStrings: ["#café"],
          recordType: "bookmark",
          targetDataVersion: 1,
          targetData: unicodeTargetMetadataBytes,
        },
      ],
    },
    expected: {
      inputsHash: "0xeedeb57f8ba01a6e0b9a676d7c734016a9d8b626d0fc65139902010ff89d52e3",
      targetDataHashes: ["0x228d85cd0a4059fc44822bd76b4a32869fc18b9513fa3e895819e253198587a5"],
    },
  },
  {
    name: "max-size-single-input",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/targets/max-size",
          tagStrings: ["#max"],
          recordType: "bookmark",
          targetDataVersion: 1,
          targetData: maxSizeTargetMetadataBytes,
        },
      ],
    },
    expected: {
      inputsHash: "0x03ef7d373231fbb4229f82eaa3c9053771705d3dc2fada39500fb82d3b86c711",
      targetDataHashes: [MAX_SIZE_HASH],
    },
  },
  {
    name: "unknown-version-garbage",
    payload: {
      inputs: [
        {
          targetURI: "https://ets.xyz/targets/opaque",
          tagStrings: ["#opaque"],
          recordType: "bookmark",
          targetDataVersion: 2,
          targetData: "0x7b",
        },
      ],
    },
    expected: {
      inputsHash: "0x5c46887670b7d4597a5b4a13999f26074fdccea8936a8d0504f8ef82b43b3b5f",
      targetDataHashes: ["0xa91eddf639b0b768929589c1a9fd21dcb0107199bdd82e55c5348018a1572f52"],
    },
  },
  {
    name: "max-size-batch",
    payload: {
      inputs: [
        ...Array.from({ length: 8 }, (_, i) => ({
          targetURI: `https://ets.xyz/targets/batch/${i}`,
          tagStrings: ["#batch"],
          recordType: "bookmark",
          targetDataVersion: 1,
          targetData: maxSizeTargetMetadataBytes,
        })),
        ...Array.from({ length: 2 }, (_, i) => ({
          targetURI: `https://ets.xyz/targets/batch/empty/${i}`,
          tagStrings: ["#batch"],
          recordType: "bookmark",
          targetDataVersion: 0,
          targetData: "0x" as Hex,
        })),
      ],
    },
    expected: {
      inputsHash: "0x27619978cb3a4f5ffc46c94192c9afe38d553e4b167a63585da35a4b2bf892b2",
      targetDataHashes: [...Array.from({ length: 8 }, () => MAX_SIZE_HASH), KECCAK_EMPTY, KECCAK_EMPTY],
    },
  },
];

export interface TargetDataClassificationFixture {
  name: string;
  targetDataVersion: number;
  targetData: Hex;
  expectedClassification: TargetDataClassification;
}

/**
 * ADR-002 bounded-garbage and classification rows for indexer tests
 * (`ets-ount.8`): every payload here is contract-valid (bounded, non-empty,
 * nonzero version) and classification is a consumer concern (spec §11.2).
 */
export const targetDataClassificationFixtures: TargetDataClassificationFixture[] = [
  {
    name: "valid-generic-web",
    targetDataVersion: 1,
    targetData: genericWebTargetMetadataBytes,
    expectedClassification: "valid",
  },
  {
    name: "valid-a2a-unknown-extension",
    targetDataVersion: 1,
    targetData: a2aAgentTargetMetadataBytes,
    expectedClassification: "valid",
  },
  {
    name: "valid-unicode-preserved",
    targetDataVersion: 1,
    targetData: unicodeTargetMetadataBytes,
    expectedClassification: "valid",
  },
  {
    name: "truncated-json-0x7b",
    targetDataVersion: 1,
    targetData: "0x7b",
    expectedClassification: "malformed",
  },
  {
    name: "duplicate-core-key",
    targetDataVersion: 1,
    targetData: stringToHex('{"title":"a","title":"b"}'),
    expectedClassification: "malformed",
  },
  {
    name: "escaped-duplicate-core-key",
    targetDataVersion: 1,
    targetData: stringToHex('{"title":"a","\\u0074itle":"b"}'),
    expectedClassification: "malformed",
  },
  {
    name: "duplicate-key-inside-extension",
    targetDataVersion: 1,
    targetData: stringToHex('{"extensions":{"https://agent.example/schemas/v1":{"a":1,"a":2}}}'),
    expectedClassification: "malformed",
  },
  {
    name: "unknown-version-2",
    targetDataVersion: 2,
    targetData: "0x7b",
    expectedClassification: "unknown",
  },
  {
    name: "number-outside-f64-range",
    targetDataVersion: 1,
    targetData: numberOutsideF64RangeBytes,
    expectedClassification: "malformed",
  },
  {
    name: "nesting-depth-over-128",
    targetDataVersion: 1,
    targetData: nestingDepthOver128Bytes,
    expectedClassification: "malformed",
  },
];

export interface TargetDataEnvelopeRejectionFixture {
  name: string;
  targetDataVersion: number;
  targetData: Hex;
  expectedError: TargetDataViolation["error"];
}

/**
 * Envelopes the contract MUST reject (spec §3.2, §7, §9, §10). Shared
 * validators reject them before signing; `ets-ount.5` asserts the matching
 * reverts onchain.
 */
export const targetDataEnvelopeRejectionFixtures: TargetDataEnvelopeRejectionFixture[] = [
  {
    name: "empty-bytes-version-1",
    targetDataVersion: 1,
    targetData: "0x",
    expectedError: "InvalidTargetDataEnvelope",
  },
  {
    name: "nonempty-bytes-version-0",
    targetDataVersion: 0,
    targetData: "0x7b",
    expectedError: "InvalidTargetDataEnvelope",
  },
  {
    name: "oversize-2049-bytes",
    targetDataVersion: 1,
    targetData: `0x${"61".repeat(2049)}` as Hex,
    expectedError: "TargetDataSizeExceeded",
  },
];
