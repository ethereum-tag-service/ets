/**
 * Sponsor test fixtures covering the four canonical sponsorship scenarios.
 *
 * Each builder returns realistic subgraph entity shapes that downstream
 * beads (ets-2y3s.1 through .4) will assert against.
 */
import type {
  ChannelData,
  ObservationDisplayData,
  TagCoinData,
  TagDetailData,
  TaggingRecordData,
  UserDetailData,
} from "@/lib/subgraph";

// ---------------------------------------------------------------------------
// Addresses (deterministic, not real keys)
// ---------------------------------------------------------------------------
export const ADDR = {
  creator: "0x1111111111111111111111111111111111111111",
  sponsor: "0x2222222222222222222222222222222222222222",
  tagger: "0x3333333333333333333333333333333333333333",
  channel: "0x4444444444444444444444444444444444444444",
  tag: "0x5555555555555555555555555555555555555555",
  target: "0x6666666666666666666666666666666666666666",
} as const;

// ---------------------------------------------------------------------------
// Tag builders
// ---------------------------------------------------------------------------
function baseTag(overrides?: Partial<TagCoinData>): TagCoinData {
  return {
    id: "1",
    coinAddress: ADDR.tag,
    displayVersion: "#hello",
    machineName: "#hello",
    timestamp: "1700000000",
    status: "TOKENIZED",
    mintedAt: "1700000500",
    creator: ADDR.creator,
    channel: { id: ADDR.channel, name: "test-channel" },
    mintChannel: null,
    volumeEth: "1.5",
    tradeCount: "10",
    lastTradeAt: "1700001000",
    totalFeesEth: "0.3",
    creatorEarningsEth: "0.15",
    tagAppliedInTaggingRecord: "5",
    ...overrides,
  };
}

function baseTagDetail(overrides?: Partial<TagDetailData>): TagDetailData {
  return {
    id: "1",
    coinAddress: ADDR.tag,
    displayVersion: "#hello",
    machineName: "#hello",
    originalInput: "hello",
    timestamp: "1700000000",
    status: "TOKENIZED",
    mintedAt: "1700000500",
    mintTxHash: "0xabc123",
    poolId: "0xpool1",
    creator: ADDR.creator,
    channel: { id: ADDR.channel, name: "test-channel" },
    volumeEth: "1.5",
    tradeCount: "10",
    lastTradeAt: "1700001000",
    totalFeesEth: "0.3",
    creatorEarningsEth: "0.15",
    minterEarningsEth: "0.05",
    channelEarningsEth: "0.1",
    protocolEarningsEth: "0.0",
    tagAppliedInTaggingRecord: "5",
    tagRemovedFromTaggingRecord: "1",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// User builder
// ---------------------------------------------------------------------------
function baseUser(overrides?: Partial<UserDetailData>): UserDetailData {
  return {
    id: ADDR.creator,
    firstSeen: "1699000000",
    lastActive: "1700001000",
    isCreator: true,
    isTagger: true,
    isChannelOwner: false,
    tagsCreated: "3",
    createdTagsAddedToTaggingRecords: "8",
    taggingRecordsCreated: "12",
    tagsApplied: "15",
    tagsRemoved: "2",
    tradeCount: "5",
    tradeVolumeEth: "2.0",
    creatorEarningsEth: "0.4",
    minterEarningsEth: "0.0",
    channelEarningsEth: "0.0",
    channelsOwned: "0",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Channel builder
// ---------------------------------------------------------------------------
function baseChannel(overrides?: Partial<ChannelData>): ChannelData {
  return {
    id: ADDR.channel,
    name: "test-channel",
    url: null,
    description: null,
    owner: ADDR.creator,
    creator: ADDR.creator,
    firstSeen: "1699000000",
    tagsPublished: "10",
    taggingRecordsPublished: "25",
    tagsApplied: "30",
    lockedByProtocol: false,
    pausedByOwner: false,
    acceptedAttributionModes: ["SELF"],
    provenanceTier: "SELF_ONLY",
    channelEarningsEth: "0",
    channelApiPolicy: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Target-data observation builder (new-schema shape, spec §11)
// ---------------------------------------------------------------------------
function baseObservation(overrides?: Partial<ObservationDisplayData>): ObservationDisplayData {
  return {
    id: "0xobs1",
    tagger: ADDR.tagger,
    channel: ADDR.channel,
    attributionMode: "SELF",
    attributionRank: 2,
    classification: "VALID",
    transactionHash: "0xtx1",
    logIndex: "1",
    blockNumber: "100",
    timestamp: "1700000000",
    title: "Example",
    description: "An example target",
    image: null,
    contentType: null,
    semanticType: null,
    publishedAt: null,
    language: null,
    contentDigest: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tagging record builder
// ---------------------------------------------------------------------------
function baseTaggingRecord(overrides?: Partial<TaggingRecordData>): TaggingRecordData {
  return {
    id: "tr-1",
    txnHash: "0xtx1",
    recordType: "TAG",
    timestamp: "1700000000",
    attributionMode: "SELF",
    tags: [{ id: "1", displayVersion: "#hello", status: "TOKENIZED", coinAddress: ADDR.tag }],
    target: {
      id: ADDR.target,
      targetURI: "https://example.com",
      targetDataObservationCount: "1",
      targetDataObservations: [baseObservation()],
    },
    taggerUser: { id: ADDR.tagger },
    gasPaidBy: { id: ADDR.sponsor },
    feeSponsorUser: { id: ADDR.sponsor },
    channel: { id: ADDR.channel, name: "test-channel" },
    operations: [
      {
        id: "0xop1",
        action: "CREATE",
        timestamp: "1700000000",
        transactionHash: "0xtx1",
        taggerUser: { id: ADDR.tagger },
        gasSponsorUser: { id: ADDR.sponsor },
        feeSponsorUser: { id: ADDR.sponsor },
        settlementPayer: null,
        attributionMode: "SELF",
        attributionSource: "OBSERVED",
        correctsOperationId: null,
        removedTagCount: "0",
      },
    ],
    gasCostWei: null,
    taggingFeeWei: null,
    targetDataFeeWei: null,
    totalFeeWei: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Scenario builders — the four sponsor scenarios
// ---------------------------------------------------------------------------

/** Creator pays their own fees — no external sponsor. */
export function selfSponsored() {
  return {
    tag: baseTagDetail({ creator: ADDR.creator }),
    taggingRecord: baseTaggingRecord({
      taggerUser: { id: ADDR.creator },
    }),
    user: baseUser({ id: ADDR.creator }),
    channel: baseChannel(),
  };
}

/** An external sponsor subsidises the tag's fees. */
export function subsidized() {
  return {
    tag: baseTagDetail({ creator: ADDR.creator }),
    taggingRecord: baseTaggingRecord({
      taggerUser: { id: ADDR.tagger },
    }),
    sponsor: baseUser({ id: ADDR.sponsor, isCreator: false, isTagger: false }),
    user: baseUser({ id: ADDR.creator }),
    channel: baseChannel(),
  };
}

/** A tagging record is removed, leaving residual sponsor data. */
export function removeOnly() {
  return {
    tag: baseTagDetail({
      tagRemovedFromTaggingRecord: "3",
      tagAppliedInTaggingRecord: "0",
    }),
    taggingRecord: baseTaggingRecord({ recordType: "REMOVE" }),
    user: baseUser(),
    channel: baseChannel(),
  };
}

/** History was corrected — record re-tagged after removal. */
export function correctedHistory() {
  const removed = baseTaggingRecord({
    id: "tr-removed",
    recordType: "REMOVE",
    timestamp: "1700000500",
  });
  const reTagged = baseTaggingRecord({
    id: "tr-retagged",
    recordType: "TAG",
    timestamp: "1700001000",
  });
  return {
    tag: baseTagDetail({
      tagAppliedInTaggingRecord: "2",
      tagRemovedFromTaggingRecord: "1",
    }),
    records: [removed, reTagged],
    user: baseUser(),
    channel: baseChannel(),
  };
}

// ---------------------------------------------------------------------------
// Convenience re-exports for one-off entity building
// ---------------------------------------------------------------------------
export const builders = {
  tag: baseTag,
  tagDetail: baseTagDetail,
  user: baseUser,
  channel: baseChannel,
  taggingRecord: baseTaggingRecord,
  observation: baseObservation,
};
