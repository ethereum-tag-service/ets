/**
 * Declared list queries (PLAIN-HTML.md §8.6). Each list route sends exactly
 * one of these documents, with the §8.5 cursor variables, as its one
 * subgraph request; its JSON view is the response, passed through. The text
 * here is the text §8.6 records and the GraphQL page shows: a test holds the
 * two equal. Observation windows are those of `lib/subgraph.ts`.
 */

import { OBSERVATION_CARD_WINDOW as CARD, OBSERVATION_RANK_WINDOW as RANK } from "@/lib/subgraph";
import type { IdFormat } from "./cursor";
import { META_SELECTION } from "./meta";

/** The newest-N window plus the per-rank windows `mergeObservationWindows` unions before selection. */
function observationWindows(indent: string): string {
  return [
    `targetDataObservations(first: ${CARD}, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }`,
    ...[2, 1, 0].map(
      (rank) =>
        `rank${rank}: targetDataObservations(where: { classification: VALID, attributionRank: ${rank} }, first: ${RANK}, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }`,
    ),
  ].join(`\n${indent}`);
}

export const OBS_FIELDS_FRAGMENT = `fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}`;

/**
 * A tagging record's fields as every record list selects them (`ActivityRow`
 * in `activity.ts`), indented for a top-level query field. Entity-scoped
 * record lists select the same fields, so they render with the same cells.
 * Documents using it end with `OBS_FIELDS_FRAGMENT`.
 */
export const RECORD_SELECTION = `id
    txnHash
    recordType
    timestamp
    gasCostWei
    totalFeeWei
    lastOperationId
    tags { id displayVersion status coinAddress }
    target {
      id
      targetURI
      targetDataObservationCount
      ${observationWindows("      ")}
    }
    taggerUser { id }
    channel { id name }
    operations(first: 5, orderBy: blockNumber, orderDirection: desc) {
      id action blockNumber timestamp transactionHash
    }`;

/**
 * The `taggingRecords` list selection every M1 records table renders
 * (`ActivityRow`): `/activity` and each entity-scoped record list.
 */
const RECORD_LIST = `taggingRecords(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    ${RECORD_SELECTION}
  }`;

export const ACTIVITY_QUERY = `query Activity($first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  ${RECORD_LIST}
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

export const TARGETS_QUERY = `query Targets($first: Int!, $orderDirection: OrderDirection!, $where: Target_filter) {
  targets(first: $first, where: $where, orderBy: created, orderDirection: $orderDirection) {
    id
    targetURI
    targetType
    created
    taggingRecordCount
    targetDataObservationCount
    ${observationWindows("    ")}
    latestRecord: taggingRecords(first: 1, orderBy: timestamp, orderDirection: desc) { id timestamp }
  }
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

/**
 * The target page's one document (PLAIN-HTML.md §7, "Target page"). The
 * page's related list is the target's observations, newest block first,
 * paged by the §8.5 cursor (`<blockNumber>:<observation id>`) over the
 * top-level `targetDataObservations` field scoped to the target. Block
 * number, not timestamp, because several blocks share a second. `target`
 * carries the target's fields, the selection windows (the
 * same windows as the targets list, so a target's selection is the same on
 * every surface) and its newest tagging records.
 */
export const TARGET_QUERY = `query Target($id: ID!, $first: Int!, $orderDirection: OrderDirection!, $where: TargetDataObservation_filter) {
  target(id: $id) {
    id
    targetURI
    targetType
    created
    taggingRecordCount
    targetDataObservationCount
    ${observationWindows("    ")}
    taggingRecords(first: 50, orderBy: timestamp, orderDirection: desc) {
      id
      txnHash
      recordType
      timestamp
      gasCostWei
      totalFeeWei
      lastOperationId
      tags { id displayVersion status coinAddress }
      taggerUser { id }
      channel { id name }
      operations(first: 5, orderBy: blockNumber, orderDirection: desc) {
        id action blockNumber timestamp transactionHash
      }
    }
  }
  targetDataObservations(first: $first, where: $where, orderBy: blockNumber, orderDirection: $orderDirection) {
    ...ObsFields
    targetDataVersion
    targetDataHash
    targetData
    targetDataFeeWei
    feeSponsorUser { id }
    taggingRecordOperation { id action taggingRecord { id } }
  }
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

/** A declared query a list view sends: its top-level list field, §8.5 sort field and id format. */
export interface DeclaredQuery {
  query: string;
  field: string;
  sortField: string;
  idFormat: IdFormat;
}

/** The target page's declared query; its list is the target's observations. */
export const DECLARED_TARGET: DeclaredQuery = {
  query: TARGET_QUERY,
  field: "targetDataObservations",
  sortField: "blockNumber",
  idFormat: "observation",
};

export const TAGS_QUERY = `query Tags($first: Int!, $orderDirection: OrderDirection!, $where: Tag_filter) {
  tags(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    id
    displayVersion
    machineName
    status
    coinAddress
    timestamp
    mintedAt
    creatorUser { id }
    channel { id name }
    mintChannel { id name }
    tagAppliedInTaggingRecord
    volumeEth
    tradeCount
    lastTradeAt
    totalFeesEth
    creatorEarningsEth
  }
  ${META_SELECTION}
}`;

export const CHANNELS_QUERY = `query Channels($first: Int!, $orderDirection: OrderDirection!, $where: Channel_filter) {
  channels(first: $first, where: $where, orderBy: firstSeen, orderDirection: $orderDirection) {
    id
    name
    url
    description
    owner
    creator
    firstSeen
    tagsPublished
    taggingRecordsPublished
    tagsApplied
    lockedByProtocol
    pausedByOwner
    acceptedAttributionModes
    provenanceTier
    channelEarningsEth
  }
  ${META_SELECTION}
}`;

export const USERS_QUERY = `query Users($first: Int!, $orderDirection: OrderDirection!, $where: User_filter) {
  users(first: $first, where: $where, orderBy: firstSeen, orderDirection: $orderDirection) {
    id
    firstSeen
    lastActive
    isCreator
    isTagger
    isChannelOwner
    isSponsor
    tagsCreated
    taggingRecordsCreated
    tagsApplied
    channelsOwned
    creatorEarningsEth
  }
  ${META_SELECTION}
}`;

/**
 * Each list's declared query with its top-level list field, its §8.5 sort
 * field and the format of its ids (decimal for records, targets and tags;
 * lowercase address for channels and users).
 */
export const DECLARED_LISTS = {
  activity: { query: ACTIVITY_QUERY, field: "taggingRecords", sortField: "timestamp", idFormat: "decimal" },
  targets: { query: TARGETS_QUERY, field: "targets", sortField: "created", idFormat: "decimal" },
  tags: { query: TAGS_QUERY, field: "tags", sortField: "timestamp", idFormat: "decimal" },
  channels: { query: CHANNELS_QUERY, field: "channels", sortField: "firstSeen", idFormat: "address" },
  users: { query: USERS_QUERY, field: "users", sortField: "firstSeen", idFormat: "address" },
} as const;

export type DeclaredListName = keyof typeof DECLARED_LISTS;
export type DeclaredList = (typeof DECLARED_LISTS)[DeclaredListName];

/**
 * The tag page's one request (PLAIN-HTML.md §7, "Tag page"): the tag, its
 * tagging records as the `/activity` selection scoped by `tags_` with the
 * §8.5 cursor nested in `and`, and `_meta`.
 */
export const TAG_QUERY = `query Tag($id: ID!, $first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  tag(id: $id) {
    id
    displayVersion
    machineName
    status
    coinAddress
    timestamp
    mintedAt
    creatorUser { id }
    channel { id name }
    minter { id }
    mintChannel { id name }
    mintTxHash
    tagAppliedInTaggingRecord
    tagRemovedFromTaggingRecord
  }
  ${RECORD_LIST}
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

/** Operations a record page reads: the subgraph's largest page, as `fetchTaggingRecord` reads them. */
export const RECORD_OPERATIONS_WINDOW = 1000;

/**
 * The record page's declared query (`/records/<id>`, its `.json` and its
 * GraphQL page): the fields of `fetchTaggingRecord` in `lib/subgraph.ts`,
 * plus `lastOperationId` and `newTagCount`, with the list observation
 * windows and operations ordered by block (M8).
 */
export const RECORD_QUERY = `query Record($id: ID!) {
  taggingRecord(id: $id) {
    id
    txnHash
    recordType
    timestamp
    attributionMode
    lastOperationId
    tags { id displayVersion status coinAddress }
    target {
      id
      targetURI
      targetType
      targetTypeKeywords
      targetDataObservationCount
      ${observationWindows("      ")}
    }
    taggerUser { id }
    gasPaidBy { id }
    channel { id name }
    gasCostWei
    operations(first: ${RECORD_OPERATIONS_WINDOW}, orderBy: blockNumber, orderDirection: desc) {
      id action blockNumber timestamp transactionHash
      taggerUser { id } gasSponsorUser { id } feeSponsorUser { id } settlementPayer { id }
      attributionMode attributionSource correctsOperationId
      newTagCount removedTagCount taggingFeeWei targetDataFeeWei totalFeeWei
    }
  }
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

/** Each detail page's declared query and its top-level entity field. */
export const DECLARED_DETAILS = {
  record: { query: RECORD_QUERY, field: "taggingRecord" },
} as const;

/** Tagging records on the home page: the latest 10 (apps/explorer SPEC.md, "Homepage"). */
export const HOME_RECORDS = 10;

/**
 * The home page's one request (`/`, `ets-o1lk.10`): the `Platform` totals,
 * the latest tagging records as the `/activity` selection, and `_meta`.
 * Totals are the subgraph's own counters, never counted from a capped list.
 */
export const HOME_QUERY = `query Home($first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  platform(id: "ETSPlatform") {
    taggingRecordCount
    tagCount
    taggerCount
    channelCountActive
  }
  ${RECORD_LIST}
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

export const DECLARED_HOME = {
  query: HOME_QUERY,
  variables: { first: HOME_RECORDS, orderDirection: "desc", where: {} },
} as const;
