/**
 * ETS Subgraph Client
 *
 * Minimal GraphQL client for querying ETS subgraph data.
 * Uses native fetch - no external dependencies.
 */

import { isGatewayUrl } from "@ethereum-tag-service/config/src/gateway";
import { CHANNEL_API_UI_ENABLED } from "./features";

const LOCAL_SUBGRAPH_URL = "http://localhost:8000/subgraphs/name/ets-local";

/** A Graph API key as a URL path segment (`/api/<key>/…`, the gateway's key-in-URL form). */
const GRAPH_KEY_SEGMENT = /^[0-9a-f]{32}$/i;

export interface SubgraphEndpoint {
  /** The URL every subgraph read is sent to. */
  url: string;
  /** Sent as `Authorization: Bearer <key>`; null sends no auth. Server-only: never rendered, logged or returned. */
  apiKey: string | null;
  /** True when a key is sent, so a reader's own query to `publicUrl` needs one too. */
  needsKey: boolean;
  /** `url` as pages, JSON and logs show it: no credentials, query string or key. */
  publicUrl: string;
}

/** What `publicSubgraphUrl` shows for a value that is not a URL. */
export const UNPARSEABLE_SUBGRAPH_URL = "(not a URL)";

/**
 * `url` with nothing secret in it. It is parsed and rebuilt from its
 * protocol, host and path alone, so userinfo, query string and fragment are
 * dropped however they are written; then any path segment shaped like a
 * Graph API key, and any occurrence of `apiKey`, is removed. A value that
 * does not parse is not shown at all.
 */
export function publicSubgraphUrl(url: string, apiKey: string | null): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return UNPARSEABLE_SUBGRAPH_URL;
  }
  const path = parsed.pathname
    .split("/")
    .filter((segment) => !GRAPH_KEY_SEGMENT.test(segment))
    .join("/");
  const shown = `${parsed.protocol}//${parsed.host}${path}`;
  return apiKey ? shown.split(apiKey).join("") : shown;
}

/**
 * The subgraph endpoint, from server-only environment variables.
 *
 * - Deployed: `SUBGRAPH_URL` is The Graph Network gateway and `GRAPH_API_KEY`
 *   its API key.
 * - The key is sent only when `SUBGRAPH_URL` is an `https:` URL whose host
 *   is exactly `gateway.thegraph.com`. Any other value, such as a Studio
 *   or local endpoint, is read with no auth, and `GRAPH_API_KEY` is ignored.
 * - Local development and tests: with `SUBGRAPH_URL` unset, reads go to
 *   `NEXT_PUBLIC_SUBGRAPH_URL` (else the local graph-node) with no auth.
 */
export function readSubgraphEndpoint(env: {
  SUBGRAPH_URL?: string;
  GRAPH_API_KEY?: string;
  NEXT_PUBLIC_SUBGRAPH_URL?: string;
}): SubgraphEndpoint {
  const configured = env.SUBGRAPH_URL?.trim();
  const url = configured || env.NEXT_PUBLIC_SUBGRAPH_URL?.trim() || LOCAL_SUBGRAPH_URL;
  const apiKey = (configured && isGatewayUrl(configured) && env.GRAPH_API_KEY?.trim()) || null;
  return { url, apiKey, needsKey: Boolean(apiKey), publicUrl: publicSubgraphUrl(url, apiKey) };
}

export const SUBGRAPH_ENDPOINT: SubgraphEndpoint = readSubgraphEndpoint({
  SUBGRAPH_URL: process.env.SUBGRAPH_URL,
  GRAPH_API_KEY: process.env.GRAPH_API_KEY,
  NEXT_PUBLIC_SUBGRAPH_URL: process.env.NEXT_PUBLIC_SUBGRAPH_URL,
});

/**
 * The one place a subgraph request is sent: every server-side read goes
 * through here. The key travels only in the `Authorization` header. A
 * redirect is refused (`redirect: "error"` rejects the fetch), so neither
 * the key nor the query body follows one; callers map the rejection to
 * `subgraph_unavailable`. Callers map the response to their errors and never
 * echo an upstream body.
 */
export function subgraphFetch(
  payload: { query: string; variables?: Record<string, unknown> },
  init: Pick<RequestInit, "cache" | "signal"> = {},
  endpoint: SubgraphEndpoint = SUBGRAPH_ENDPOINT,
): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
  return fetch(endpoint.url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    ...init,
    redirect: "error",
  });
}

/** A tag's subgraph status: REGISTERED (no coin, `coinAddress` null) or TOKENIZED (coin minted). */
export type TagStatus = "REGISTERED" | "TOKENIZED";

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string }>;
}

/** The subgraph answered 429. `retryAfter` is its raw `Retry-After` header, if any. */
export class SubgraphRateLimitError extends Error {
  constructor(readonly retryAfter: string | null) {
    super("Subgraph request failed: 429");
    this.name = "SubgraphRateLimitError";
  }
}

/**
 * Execute a GraphQL query against the ETS subgraph. A 429 throws
 * `SubgraphRateLimitError`; every other failure throws an `Error` whose
 * message is the status alone or a fixed text. The gateway reports a bad
 * key or a reached spending cap as 200 with `errors` (or 401, 402, 403);
 * the upstream text is never put in the message.
 */
export async function query<T>(graphqlQuery: string, variables?: Record<string, unknown>): Promise<T> {
  const response = await subgraphFetch({ query: graphqlQuery, variables });

  if (response.status === 429) {
    throw new SubgraphRateLimitError(response.headers.get("retry-after"));
  }

  if (!response.ok) {
    throw new Error(`Subgraph request failed: ${response.status}`);
  }

  const result: GraphQLResponse<T> = await response.json();

  if (result.errors?.length) {
    throw new Error("Subgraph response carried errors");
  }

  if (!result.data) {
    throw new Error("No data returned from subgraph");
  }

  return result.data;
}

// === Platform Queries ===

export interface PlatformData {
  // Tag stats
  tagCount: string;
  mintedTagCount: string;
  // Trading stats
  totalVolumeEth: string;
  totalTradeCount: string;
  traderCount: string;
  tradingFeesRevenueEth: string;
  // Tagging stats
  taggingRecordCount: string;
  taggerCount: string;
  taggingFeesRevenueEth: string;
  // Target-data fees (one per raw input carrying target data)
  targetDataFeesRevenueEth: string;
  // Combined: trading + tagging + target-data
  totalRevenueEth: string;
  // Channel stats
  channelCountActive: string;
}

interface PlatformQueryResult {
  platform: PlatformData | null;
}

export async function fetchPlatform(): Promise<PlatformData | null> {
  const result = await query<PlatformQueryResult>(`
    query {
      platform(id: "ETSPlatform") {
        tagCount
        mintedTagCount
        totalVolumeEth
        totalTradeCount
        traderCount
        tradingFeesRevenueEth
        taggingRecordCount
        taggerCount
        taggingFeesRevenueEth
        targetDataFeesRevenueEth
        totalRevenueEth
        channelCountActive
      }
    }
  `);
  return result.platform;
}

// === TAG Coin Data ===

/**
 * TAG coin data structure for Explorer UI
 * Combines Tag entity with optional metrics
 */
export interface TagCoinData {
  // Core tag fields
  id: string; // sequential tag ID (also serves as token number)
  coinAddress: string | null; // coin address (null while REGISTERED)
  displayVersion: string;
  machineName: string;
  timestamp: string; // creation (registered) timestamp
  status: TagStatus;
  mintedAt: string; // tokenization timestamp ("0" if not yet tokenized)

  // Creator info
  creator: string;

  // Channel info — `channel` is the registration channel (always set);
  // `mintChannel` is the tokenization channel (null until minted; null for
  // legacy pre-channel-flow mints).
  channel: {
    id: string;
    name: string;
  };
  mintChannel: {
    id: string;
    name: string;
  } | null;

  // Trading stats from Tag entity
  volumeEth: string;
  tradeCount: string;
  lastTradeAt: string | null;
  // Per-tag economic flow. `totalFeesEth` is the GROSS LP-fee revenue this
  // tag's coin has generated on Clanker (sum of all four reward slots
  // before distribution). The slice fields are the role-specific cuts.
  // Protocol's 40% slice rolls up to Platform.protocolEarningsEth, not per-tag.
  // For registered-only tags these all stay "0".
  totalFeesEth: string;
  creatorEarningsEth: string;

  // Usage stats
  tagAppliedInTaggingRecord: string;

  // Optional metrics (from TagCoinMetrics if available)
  metrics?: {
    currentPriceEth: string;
    volume24hEth: string;
    marketCapEth: string;
    holderCount: string;
    totalSupply: string;
  };
}

interface TagCoinQueryResult {
  tags: Array<{
    id: string;
    coinAddress: string | null;
    displayVersion: string;
    machineName: string;
    timestamp: string;
    status: TagStatus;
    mintedAt: string;
    creatorUser: { id: string };
    channel: { id: string; name: string };
    mintChannel: { id: string; name: string } | null;
    volumeEth: string;
    tradeCount: string;
    lastTradeAt: string | null;
    totalFeesEth: string;
    creatorEarningsEth: string;
    tagAppliedInTaggingRecord: string;
  }>;
}

/**
 * Fetch all TAG coins with trading data
 */
export async function fetchTagCoins(
  first = 100,
  skip = 0,
  orderBy = "timestamp",
  orderDirection = "desc",
): Promise<TagCoinData[]> {
  const result = await query<TagCoinQueryResult>(
    `
    query TagCoins($first: Int!, $skip: Int!, $orderBy: Tag_orderBy!, $orderDirection: OrderDirection!) {
      tags(
        first: $first
        skip: $skip
        orderBy: $orderBy
        orderDirection: $orderDirection
      ) {
        id
        coinAddress
        displayVersion
        machineName
        timestamp
        status
        mintedAt
        creatorUser { id }
        channel { id name }
        mintChannel { id name }
        volumeEth
        tradeCount
        lastTradeAt
        totalFeesEth
        creatorEarningsEth
        tagAppliedInTaggingRecord
      }
    }
  `,
    { first, skip, orderBy, orderDirection },
  );

  return result.tags.map((tag) => ({
    id: tag.id,
    coinAddress: tag.coinAddress,
    displayVersion: tag.displayVersion,
    machineName: tag.machineName,
    timestamp: tag.timestamp,
    status: tag.status,
    mintedAt: tag.mintedAt,
    creator: tag.creatorUser.id,
    channel: tag.channel,
    mintChannel: tag.mintChannel,
    volumeEth: tag.volumeEth,
    tradeCount: tag.tradeCount,
    lastTradeAt: tag.lastTradeAt,
    totalFeesEth: tag.totalFeesEth,
    creatorEarningsEth: tag.creatorEarningsEth,
    tagAppliedInTaggingRecord: tag.tagAppliedInTaggingRecord,
  }));
}

/**
 * Fetch trending TAG coins (by volume)
 */
export async function fetchTrendingTags(limit = 10): Promise<TagCoinData[]> {
  return fetchTagCoins(limit, 0, "volumeEth", "desc");
}

// === Tagging Record Data ===

export type AttributionMode = "ASSERTED" | "DELEGATED" | "SELF" | "IMPLICIT_SELF";
export type ProvenanceTier = "UNCONFIGURED" | "SELF_ONLY" | "CONSENT_REQUIRED" | "ANY";

// === Target-data observations (spec §11) ===
//
// A Target has no canonical metadata. Immutable TargetDataObservation entities
// carry everything producers have asserted about it; conflicting observations
// coexist, and which one Tagscan displays is always a consumer-side, derived
// choice (lib/observations.ts implements the §11.3 default policy). Every
// value below is an unverified producer assertion: render it escaped, never as
// markup, and pass URIs through safeExternalUrl / safeImageUrl before use.

export type TargetDataClassification = "VALID" | "MALFORMED" | "UNKNOWN";

/**
 * Observation fields fetched wherever a target is displayed (feeds, cards,
 * tables): full provenance + the parsed v0 projection, but NOT the raw
 * payload bytes — those are detail-page-only (ObservationDetailData).
 */
export interface ObservationDisplayData {
  id: string;
  /** Producer: the address the observation is attributed to. */
  tagger: string;
  /** Channel contract address the input was executed through. */
  channel: string;
  /** Resolved mode of the executing action — may differ from the record's stored mode. */
  attributionMode: AttributionMode;
  /** Selection-policy ordering field: SELF ≡ IMPLICIT_SELF = 2 > DELEGATED = 1 > ASSERTED = 0. */
  attributionRank: number;
  classification: TargetDataClassification;
  transactionHash: string;
  logIndex: string;
  blockNumber: string;
  timestamp: string;
  // Parsed v0 projection — populated only when classification === "VALID".
  title: string | null;
  description: string | null;
  image: string | null;
  contentType: string | null;
  semanticType: string | null;
  publishedAt: string | null;
  language: string | null;
  contentDigest: string | null;
}

/** Adds the raw payload for byte-level inspection on the target detail page. */
export interface ObservationDetailData extends ObservationDisplayData {
  targetDataVersion: number;
  /** keccak256 of the exact emitted bytes (identifies the payload, not the observation). */
  targetDataHash: string;
  /** The exact submitted bytes, hex-encoded — extensions included, never flattened. */
  targetData: string;
  /** ETS target-data fee paid to publish this observation (wei); "0" when the fee was zero. */
  targetDataFeeWei: string;
}

export const OBSERVATION_DISPLAY_FIELDS = `
  id
  tagger
  channel
  attributionMode
  attributionRank
  classification
  transactionHash
  logIndex
  blockNumber
  timestamp
  title
  description
  image
  contentType
  semanticType
  publishedAt
  language
  contentDigest
`;

const OBSERVATION_FRAGMENT = `
fragment ObsFields on TargetDataObservation {
  ${OBSERVATION_DISPLAY_FIELDS}
}
`;

const OBSERVATION_DETAIL_FRAGMENT = `
${OBSERVATION_FRAGMENT}
fragment ObsDetailFields on TargetDataObservation {
  ...ObsFields
  targetDataVersion
  targetDataHash
  targetData
  targetDataFeeWei
}
`;

// Fetch windows. The subgraph can only order by ONE field, and a newest-N
// window alone is spam-evictable: N newer weak-attribution observations would
// push the strongest one out of the window and invert the §11.3 selection. So
// every target fetches the newest-N window for context PLUS the newest few
// VALID observations at each attribution rank (rank2/rank1/rank0 aliases
// below); mergeObservationWindows unions them before selection, so the policy
// winner is in the fetched set. Windows order by blockNumber, the policy's
// second key (lib/observations.ts): Base makes several blocks a second, so a
// timestamp order would not put the newest block first.
export const OBSERVATION_CARD_WINDOW = 10;
const OBSERVATION_DETAIL_WINDOW = 100;
export const OBSERVATION_RANK_WINDOW = 5;

/** Target as embedded in tagging-record payloads: identity + observation window. */
export interface ObservedTargetData {
  id: string;
  targetURI: string;
  /** Lifetime observation count (includes malformed/unknown). */
  targetDataObservationCount: string;
  /** Merged fetch window (timestamp + per-rank); selection is client-side (lib/observations.ts). */
  targetDataObservations: ObservationDisplayData[];
}

function rankWindows(fields: string): string {
  return [2, 1, 0]
    .map(
      (rank) => `
  rank${rank}: targetDataObservations(
    where: { classification: VALID, attributionRank: ${rank} }
    first: ${OBSERVATION_RANK_WINDOW}
    orderBy: blockNumber
    orderDirection: desc
  ) {
    ${fields}
  }`,
    )
    .join("");
}

const TARGET_EMBED_FIELDS = `
  id
  targetURI
  targetDataObservationCount
  targetDataObservations(first: ${OBSERVATION_CARD_WINDOW}, orderBy: blockNumber, orderDirection: desc) {
    ...ObsFields
  }
  ${rankWindows("...ObsFields")}
`;

/** The per-rank anti-eviction aliases a raw query result carries alongside the timestamp window. */
export interface ObservationRankWindows<T extends { id: string } = ObservationDisplayData> {
  rank2?: T[];
  rank1?: T[];
  rank0?: T[];
}

/**
 * Union of the timestamp window and the per-rank windows, deduped by id.
 * Guarantees the §11.3 winner is present even when newer weaker-attribution
 * observations fill the entire timestamp window.
 */
export function mergeObservationWindows<T extends { id: string }>(
  windows: { targetDataObservations: T[] } & ObservationRankWindows<T>,
): T[] {
  const byId = new Map<string, T>();
  for (const list of [windows.targetDataObservations, windows.rank2, windows.rank1, windows.rank0]) {
    for (const o of list ?? []) byId.set(o.id, o);
  }
  return [...byId.values()];
}

/**
 * Collapse a raw target's windows into the public single-list shape. The
 * returned object drops the rank aliases at runtime; its type keeps them as
 * the optional props they already were, so it stays assignable to the public
 * target shapes.
 */
function normalizeTargetWindows<
  TObs extends { id: string },
  TTarget extends { targetDataObservations: TObs[] } & ObservationRankWindows<TObs>,
>(target: TTarget): TTarget {
  const merged = mergeObservationWindows(target);
  const { rank2: _r2, rank1: _r1, rank0: _r0, ...rest } = target;
  return { ...rest, targetDataObservations: merged } as TTarget;
}

function normalizeRecordTarget<
  TObs extends { id: string },
  TRecord extends { target: { targetDataObservations: TObs[] } & ObservationRankWindows<TObs> },
>(record: TRecord): TRecord {
  return { ...record, target: normalizeTargetWindows(record.target) };
}

export interface TaggingRecordData {
  id: string;
  txnHash: string;
  recordType: string;
  timestamp: string;
  attributionMode: AttributionMode;
  tags: Array<{
    id: string;
    displayVersion: string;
    // Status + coinAddress so the homepage feeds can render dual-tone chips
    // via isTokenizedTag() (tokenized → solid ink mark, registered →
    // neutral chip). Matches the /tags listing chip rule.
    status: TagStatus;
    coinAddress: string | null;
  }>;
  target: ObservedTargetData;
  taggerUser: {
    id: string;
  };
  gasPaidBy: {
    id: string;
  };
  feeSponsorUser: {
    id: string;
  } | null;
  channel: {
    id: string;
    name: string;
  };
  // Cost accounting — nullable because pre-sponsor records can have null fee/gas.
  // The three fee fields describe the MOST RECENT operation only (per the
  // schema): `totalFeeWei` = `taggingFeeWei` + `targetDataFeeWei` (subgraph
  // v0.1.2+). For a record's full fee history, sum operations[].totalFeeWei;
  // operations[].taggingFeeWei alone omits the target-data fee.
  gasCostWei: string | null;
  taggingFeeWei: string | null;
  targetDataFeeWei: string | null;
  totalFeeWei: string | null;
  operations: TaggingRecordOperationPreviewData[];
}

// Raw wire shape: targets still carry the per-rank anti-eviction aliases,
// collapsed by normalizeRecordTarget before anything else sees them.
type RawTaggingRecord = Omit<TaggingRecordData, "target"> & {
  target: ObservedTargetData & ObservationRankWindows;
};

interface TaggingRecordsQueryResult {
  taggingRecords: RawTaggingRecord[];
}

export interface TaggingRecordOperationPreviewData {
  id: string;
  action: string;
  timestamp: string;
  transactionHash: string;
  taggerUser: {
    id: string;
  };
  gasSponsorUser: {
    id: string;
  };
  feeSponsorUser: {
    id: string;
  } | null;
  settlementPayer: {
    id: string;
  } | null;
  attributionMode: AttributionMode;
  attributionSource: string;
  correctsOperationId: string | null;
  // Tags this operation removed (BigInt string). The record's `tags` is the
  // post-operation set, so a partial REMOVE leaves tags in place.
  removedTagCount: string;
}

const TAGGING_RECORD_FIELDS = `
  id
  txnHash
  recordType
  timestamp
  attributionMode
  tags {
    id
    displayVersion
    status
    coinAddress
  }
  target {
    ${TARGET_EMBED_FIELDS}
  }
  taggerUser {
    id
  }
  gasPaidBy {
    id
  }
  feeSponsorUser {
    id
  }
  channel {
    id
    name
  }
  gasCostWei
  taggingFeeWei
  targetDataFeeWei
  totalFeeWei
  operations(
    first: 1
    orderBy: timestamp
    orderDirection: desc
  ) {
    id
    action
    timestamp
    transactionHash
    taggerUser { id }
    gasSponsorUser { id }
    feeSponsorUser { id }
    settlementPayer { id }
    attributionMode
    attributionSource
    correctsOperationId
    removedTagCount
  }
`;

/**
 * Fetch recent tagging records
 */
export async function fetchRecentTaggingRecords(limit = 10): Promise<TaggingRecordData[]> {
  const result = await query<TaggingRecordsQueryResult>(
    `
    query RecentTaggingRecords($first: Int!) {
      taggingRecords(
        first: $first
        orderBy: timestamp
        orderDirection: desc
      ) {
        ${TAGGING_RECORD_FIELDS}
      }
    }
    ${OBSERVATION_FRAGMENT}
  `,
    { first: limit },
  );
  return result.taggingRecords.map(normalizeRecordTarget);
}

// === Single Tagging Record (detail page) ===

// Richer payload for the /records/[id] detail page — adds target-type metadata
// (targetType, targetTypeKeywords), a wider observation window (so the page
// can join observations to this record's transactions via transactionHash —
// the event carries no record pointer, spec §5), and the FULL operation
// history (all ops) rather than just the latest one.
export interface TaggingRecordDetailData extends Omit<TaggingRecordData, "target" | "operations"> {
  target: TaggingRecordData["target"] & {
    targetType: string;
    targetTypeKeywords: string[] | null;
  };
  operations: Array<
    TaggingRecordData["operations"][number] & {
      blockNumber: string;
      // Per-operation ETS protocol fees (wei): totalFeeWei = taggingFeeWei + targetDataFeeWei.
      taggingFeeWei: string;
      targetDataFeeWei: string;
      totalFeeWei: string;
    }
  >;
}

interface TaggingRecordDetailQueryResult {
  taggingRecord:
    | (Omit<TaggingRecordDetailData, "target"> & {
        target: TaggingRecordDetailData["target"] & ObservationRankWindows;
      })
    | null;
}

const TAGGING_RECORD_DETAIL_FIELDS = `
  id
  txnHash
  recordType
  timestamp
  attributionMode
  tags {
    id
    displayVersion
    status
    coinAddress
  }
  target {
    id
    targetURI
    targetType
    targetTypeKeywords
    targetDataObservationCount
    targetDataObservations(first: ${OBSERVATION_DETAIL_WINDOW}, orderBy: blockNumber, orderDirection: desc) {
      ...ObsFields
    }
    ${rankWindows("...ObsFields")}
  }
  taggerUser {
    id
  }
  gasPaidBy {
    id
  }
  feeSponsorUser {
    id
  }
  channel {
    id
    name
  }
  gasCostWei
  taggingFeeWei
  targetDataFeeWei
  totalFeeWei
  # NOTE: desc so operations[0] is the LATEST op — matches the list query's
  # invariant (first:1, desc) so the shared TaggingRecordData.operations shape
  # carries a single "latest is first" contract. recordAction() relies on this.
  # OperationTimeline reverses for chronological display.
  # first: 1000 (the subgraph's max page; the default is 100) because the
  # record page sums every operation's fees.
  operations(first: 1000, orderBy: timestamp, orderDirection: desc) {
    id
    action
    blockNumber
    timestamp
    transactionHash
    taggerUser { id }
    gasSponsorUser { id }
    feeSponsorUser { id }
    settlementPayer { id }
    attributionMode
    attributionSource
    correctsOperationId
    removedTagCount
    taggingFeeWei
    targetDataFeeWei
    totalFeeWei
  }
`;

/**
 * Fetch a single tagging record by id with full operation history + the
 * target's observation window. Returns null if the record doesn't exist.
 *
 * Subgraph entity ids are stored lowercase, so the id is normalized at the
 * boundary — mixed-case ids pasted from another explorer don't 404 silently.
 * Mirrors the convention used by fetchTag / fetchChannel / fetchUser.
 */
export async function fetchTaggingRecord(id: string): Promise<TaggingRecordDetailData | null> {
  const result = await query<TaggingRecordDetailQueryResult>(
    `
    query TaggingRecord($id: ID!) {
      taggingRecord(id: $id) {
        ${TAGGING_RECORD_DETAIL_FIELDS}
      }
    }
    ${OBSERVATION_FRAGMENT}
  `,
    { id: id.toLowerCase() },
  );
  return result.taggingRecord ? normalizeRecordTarget(result.taggingRecord) : null;
}

// === Creator Data ===

export interface CreatorData {
  id: string;
  tagsCreated: string;
  creatorEarningsEth: string;
}

interface CreatorsQueryResult {
  users: CreatorData[];
}

/**
 * Fetch top creators by earnings
 */
export async function fetchTopCreators(limit = 10): Promise<CreatorData[]> {
  const result = await query<CreatorsQueryResult>(
    `
    query TopCreators($first: Int!) {
      users(
        first: $first
        orderBy: creatorEarningsEth
        orderDirection: desc
        where: { isCreator: true }
      ) {
        id
        tagsCreated
        creatorEarningsEth
      }
    }
  `,
    { first: limit },
  );
  return result.users;
}

// === Top Users (by activity) ===

export interface TopUserData {
  id: string;
  tagsCreated: string;
  taggingRecordsCreated: string;
}

interface TopUsersQueryResult {
  users: TopUserData[];
}

/**
 * Fetch top users by activity (tags created + tagging records created)
 * Note: We fetch more than needed and sort client-side since subgraph
 * doesn't support computed field ordering
 */
export async function fetchTopUsers(limit = 10): Promise<TopUserData[]> {
  // Fetch users ordered by taggingRecordsCreated (primary activity metric)
  // Then sort client-side by combined activity
  const result = await query<TopUsersQueryResult>(
    `
    query TopUsers($first: Int!) {
      users(
        first: $first
        orderBy: taggingRecordsCreated
        orderDirection: desc
      ) {
        id
        tagsCreated
        taggingRecordsCreated
      }
    }
  `,
    { first: limit * 3 }, // Fetch extra to ensure we get top users after sorting
  );

  // Sort by combined activity (tags + records) and return top N
  return result.users
    .map((user) => ({
      ...user,
      totalActivity: Number.parseInt(user.tagsCreated, 10) + Number.parseInt(user.taggingRecordsCreated, 10),
    }))
    .sort((a, b) => b.totalActivity - a.totalActivity)
    .slice(0, limit);
}

// === Channel Data ===

export interface ChannelData {
  id: string;
  name: string;
  /** Set by the channel's owner; any bytes the contract accepted. Untrusted text, null when unset. */
  url: string | null;
  /** Set by the channel's owner. Untrusted text, null when unset. */
  description: string | null;
  owner: string;
  creator: string;
  firstSeen: string;
  tagsPublished: string;
  taggingRecordsPublished: string;
  tagsApplied: string;
  lockedByProtocol: boolean;
  pausedByOwner: boolean | null;
  acceptedAttributionModes: AttributionMode[];
  provenanceTier: ProvenanceTier;
  // Real trading-fee earnings (CHANNEL slice of TAG coin LP fees). "0" until a
  // coin of a tag published through this channel trades.
  channelEarningsEth: string;
  channelApiPolicy?: ChannelPolicySnapshotData | null;
}

interface ChannelsQueryResult {
  channels: ChannelData[];
}

interface ChannelQueryResult {
  channel: ChannelData | null;
  channelApiPolicy?: ChannelPolicySnapshotData | null;
}

export interface ChannelPolicySnapshotData {
  apiEnabled: boolean;
  fundingModes: string[];
  attributionModes: string[];
  signerCount: string;
  routerSubmitterCount: string;
  lifetimeRequests: string;
  currentPolicyRevision: string;
}

const CHANNEL_FIELDS = `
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
`;

/**
 * Fetch all channels
 */
export async function fetchChannels(
  first = 100,
  skip = 0,
  orderBy = "taggingRecordsPublished",
  orderDirection = "desc",
): Promise<ChannelData[]> {
  const result = await query<ChannelsQueryResult>(
    `
    query Channels($first: Int!, $skip: Int!, $orderBy: Channel_orderBy!, $orderDirection: OrderDirection!) {
      channels(
        first: $first
        skip: $skip
        orderBy: $orderBy
        orderDirection: $orderDirection
      ) {
        ${CHANNEL_FIELDS}
      }
    }
  `,
    { first, skip, orderBy, orderDirection },
  );
  return result.channels;
}

/**
 * Fetch a single channel by address
 */
export async function fetchChannel(address: string): Promise<ChannelData | null> {
  const channelApiPolicySelection = CHANNEL_API_UI_ENABLED
    ? `
      channelApiPolicy(id: $id) {
        apiEnabled
        fundingModes
        attributionModes
        signerCount
        routerSubmitterCount
        lifetimeRequests
        currentPolicyRevision
      }
    `
    : "";

  const result = await query<ChannelQueryResult>(
    `
    query Channel($id: ID!) {
      channel(id: $id) {
        ${CHANNEL_FIELDS}
      }
      ${channelApiPolicySelection}
    }
  `,
    { id: address.toLowerCase() },
  );
  if (!result.channel) {
    return null;
  }

  return {
    ...result.channel,
    channelApiPolicy: CHANNEL_API_UI_ENABLED ? (result.channelApiPolicy ?? null) : null,
  };
}

/**
 * Fetch tagging records for a specific channel
 */
export async function fetchChannelTaggingRecords(
  channelId: string,
  limit = 20,
  skip = 0,
): Promise<TaggingRecordData[]> {
  const result = await query<TaggingRecordsQueryResult>(
    `
    query ChannelTaggingRecords($channelId: String!, $first: Int!, $skip: Int!) {
      taggingRecords(
        first: $first
        skip: $skip
        orderBy: timestamp
        orderDirection: desc
        where: { channel: $channelId }
      ) {
        ${TAGGING_RECORD_FIELDS}
      }
    }
    ${OBSERVATION_FRAGMENT}
  `,
    { channelId: channelId.toLowerCase(), first: limit, skip },
  );
  return result.taggingRecords.map(normalizeRecordTarget);
}

/**
 * Fetch tags published by a specific channel
 */
export async function fetchChannelTags(channelId: string, limit = 20, skip = 0): Promise<TagCoinData[]> {
  const result = await query<TagCoinQueryResult>(
    `
    query ChannelTags($channelId: String!, $first: Int!, $skip: Int!) {
      tags(
        first: $first
        skip: $skip
        orderBy: timestamp
        orderDirection: desc
        where: { channel: $channelId }
      ) {
        id
        coinAddress
        displayVersion
        machineName
        timestamp
        status
        mintedAt
        creatorUser { id }
        channel { id name }
        mintChannel { id name }
        volumeEth
        tradeCount
        lastTradeAt
        totalFeesEth
        creatorEarningsEth
        tagAppliedInTaggingRecord
      }
    }
  `,
    { channelId: channelId.toLowerCase(), first: limit, skip },
  );

  return result.tags.map((tag) => ({
    id: tag.id,
    coinAddress: tag.coinAddress,
    displayVersion: tag.displayVersion,
    machineName: tag.machineName,
    timestamp: tag.timestamp,
    status: tag.status,
    mintedAt: tag.mintedAt,
    creator: tag.creatorUser.id,
    channel: tag.channel,
    mintChannel: tag.mintChannel,
    volumeEth: tag.volumeEth,
    tradeCount: tag.tradeCount,
    lastTradeAt: tag.lastTradeAt,
    totalFeesEth: tag.totalFeesEth,
    creatorEarningsEth: tag.creatorEarningsEth,
    tagAppliedInTaggingRecord: tag.tagAppliedInTaggingRecord,
  }));
}

// === Tag Detail Data ===

export interface TagDetailData {
  id: string; // sequential tag ID (also serves as token number)
  coinAddress: string | null; // coin address (null while REGISTERED)
  displayVersion: string;
  machineName: string;
  originalInput: string;
  timestamp: string;
  status: TagStatus;
  mintedAt: string;
  mintTxHash: string | null;
  poolId: string | null;
  // Creator and Channel
  creator: string;
  channel: {
    id: string;
    name: string;
  };
  // Trading stats
  volumeEth: string;
  tradeCount: string;
  lastTradeAt: string | null;
  // Full trading-fee split (real distributions): gross + the four role slices.
  totalFeesEth: string;
  creatorEarningsEth: string;
  minterEarningsEth: string;
  channelEarningsEth: string;
  protocolEarningsEth: string;
  // Usage stats
  tagAppliedInTaggingRecord: string;
  tagRemovedFromTaggingRecord: string;
}

interface TagDetailQueryResult {
  tag: {
    id: string;
    coinAddress: string | null;
    displayVersion: string;
    machineName: string;
    originalInput: string;
    timestamp: string;
    status: TagStatus;
    mintedAt: string;
    mintTxHash: string | null;
    poolId: string | null;
    creatorUser: { id: string };
    channel: { id: string; name: string };
    volumeEth: string;
    tradeCount: string;
    lastTradeAt: string | null;
    totalFeesEth: string;
    creatorEarningsEth: string;
    minterEarningsEth: string;
    channelEarningsEth: string;
    protocolEarningsEth: string;
    tagAppliedInTaggingRecord: string;
    tagRemovedFromTaggingRecord: string;
  } | null;
}

/**
 * Fetch a single tag by sequential ID with full details
 */
export async function fetchTag(tagId: string): Promise<TagDetailData | null> {
  const result = await query<TagDetailQueryResult>(
    `
    query Tag($id: ID!) {
      tag(id: $id) {
        id
        coinAddress
        displayVersion
        machineName
        originalInput
        timestamp
        status
        mintedAt
        mintTxHash
        poolId
        creatorUser { id }
        channel { id name }
        volumeEth
        tradeCount
        lastTradeAt
        totalFeesEth
        creatorEarningsEth
        minterEarningsEth
        channelEarningsEth
        protocolEarningsEth
        tagAppliedInTaggingRecord
        tagRemovedFromTaggingRecord
      }
    }
  `,
    { id: tagId.toLowerCase() },
  );

  if (!result.tag) return null;

  return {
    id: result.tag.id,
    coinAddress: result.tag.coinAddress,
    displayVersion: result.tag.displayVersion,
    machineName: result.tag.machineName,
    originalInput: result.tag.originalInput,
    timestamp: result.tag.timestamp,
    status: result.tag.status,
    mintedAt: result.tag.mintedAt,
    mintTxHash: result.tag.mintTxHash,
    poolId: result.tag.poolId,
    creator: result.tag.creatorUser.id,
    channel: result.tag.channel,
    volumeEth: result.tag.volumeEth,
    tradeCount: result.tag.tradeCount,
    lastTradeAt: result.tag.lastTradeAt,
    totalFeesEth: result.tag.totalFeesEth,
    creatorEarningsEth: result.tag.creatorEarningsEth,
    minterEarningsEth: result.tag.minterEarningsEth,
    channelEarningsEth: result.tag.channelEarningsEth,
    protocolEarningsEth: result.tag.protocolEarningsEth,
    tagAppliedInTaggingRecord: result.tag.tagAppliedInTaggingRecord,
    tagRemovedFromTaggingRecord: result.tag.tagRemovedFromTaggingRecord,
  };
}

/**
 * Fetch tagging records for a specific tag
 */
export async function fetchTagTaggingRecords(tagId: string, limit = 20): Promise<TaggingRecordData[]> {
  const result = await query<TaggingRecordsQueryResult>(
    `
    query TagTaggingRecords($tagId: String!, $first: Int!) {
      taggingRecords(
        first: $first
        orderBy: timestamp
        orderDirection: desc
        where: { tags_contains: [$tagId] }
      ) {
        ${TAGGING_RECORD_FIELDS}
      }
    }
    ${OBSERVATION_FRAGMENT}
  `,
    { tagId: tagId.toLowerCase(), first: limit },
  );
  return result.taggingRecords.map(normalizeRecordTarget);
}

// === User Detail Data ===

export interface UserDetailData {
  id: string;
  firstSeen: string;
  lastActive: string;
  // Roles
  isCreator: boolean;
  isTagger: boolean;
  isChannelOwner: boolean;
  // Creation stats
  tagsCreated: string;
  createdTagsAddedToTaggingRecords: string;
  // Tagging stats
  taggingRecordsCreated: string;
  tagsApplied: string;
  tagsRemoved: string;
  // Trading stats
  tradeCount: string;
  tradeVolumeEth: string;
  // Earnings — real trading-fee slices the user has received (no protocol
  // slice: PROTOCOL is a platform-level destination, not a per-user role).
  creatorEarningsEth: string;
  minterEarningsEth: string;
  channelEarningsEth: string;
  // Channel ownership
  channelsOwned: string;
}

interface UserDetailQueryResult {
  user: UserDetailData | null;
}

/**
 * Fetch a single user by address with full details
 */
export async function fetchUser(address: string): Promise<UserDetailData | null> {
  const result = await query<UserDetailQueryResult>(
    `
    query User($id: ID!) {
      user(id: $id) {
        id
        firstSeen
        lastActive
        isCreator
        isTagger
        isChannelOwner
        tagsCreated
        createdTagsAddedToTaggingRecords
        taggingRecordsCreated
        tagsApplied
        tagsRemoved
        tradeCount
        tradeVolumeEth
        creatorEarningsEth
        minterEarningsEth
        channelEarningsEth
        channelsOwned
      }
    }
  `,
    { id: address.toLowerCase() },
  );
  return result.user;
}

/**
 * Fetch tags created by a specific user
 */
export async function fetchUserCreatedTags(userId: string, limit = 20): Promise<TagCoinData[]> {
  const result = await query<TagCoinQueryResult>(
    `
    query UserCreatedTags($userId: String!, $first: Int!) {
      tags(
        first: $first
        orderBy: timestamp
        orderDirection: desc
        where: { creatorUser: $userId }
      ) {
        id
        coinAddress
        displayVersion
        machineName
        timestamp
        status
        mintedAt
        creatorUser { id }
        channel { id name }
        mintChannel { id name }
        volumeEth
        tradeCount
        lastTradeAt
        totalFeesEth
        creatorEarningsEth
        tagAppliedInTaggingRecord
      }
    }
  `,
    { userId: userId.toLowerCase(), first: limit },
  );

  return result.tags.map((tag) => ({
    id: tag.id,
    coinAddress: tag.coinAddress,
    displayVersion: tag.displayVersion,
    machineName: tag.machineName,
    timestamp: tag.timestamp,
    status: tag.status,
    mintedAt: tag.mintedAt,
    creator: tag.creatorUser.id,
    channel: tag.channel,
    mintChannel: tag.mintChannel,
    volumeEth: tag.volumeEth,
    tradeCount: tag.tradeCount,
    lastTradeAt: tag.lastTradeAt,
    totalFeesEth: tag.totalFeesEth,
    creatorEarningsEth: tag.creatorEarningsEth,
    tagAppliedInTaggingRecord: tag.tagAppliedInTaggingRecord,
  }));
}

/**
 * Fetch tagging records created by a specific user
 */
export async function fetchUserTaggingRecords(userId: string, limit = 20): Promise<TaggingRecordData[]> {
  const result = await query<TaggingRecordsQueryResult>(
    `
    query UserTaggingRecords($userId: String!, $first: Int!) {
      taggingRecords(
        first: $first
        orderBy: timestamp
        orderDirection: desc
        where: { taggerUser: $userId }
      ) {
        ${TAGGING_RECORD_FIELDS}
      }
    }
    ${OBSERVATION_FRAGMENT}
  `,
    { userId: userId.toLowerCase(), first: limit },
  );
  return result.taggingRecords.map(normalizeRecordTarget);
}

/**
 * Fetch channels owned by a specific user
 */
export async function fetchUserChannels(userId: string): Promise<ChannelData[]> {
  const result = await query<ChannelsQueryResult>(
    `
    query UserChannels($userId: String!) {
      channels(
        orderBy: taggingRecordsPublished
        orderDirection: desc
        where: { owner: $userId }
      ) {
        ${CHANNEL_FIELDS}
      }
    }
  `,
    { userId: userId.toLowerCase() },
  );
  return result.channels;
}

// ─── Targets ────────────────────────────────────────────────────────────────
//
// Target is the URI a tagging record cites. Onchain it's just (id, URI,
// createdBy, created) — there is no canonical metadata. Everything else
// readers see comes from immutable target-data observations (spec §11), so
// the listing fetches the identity fields, the citation count, and an
// observation window for the client-side display selection.
export interface TargetData {
  id: string; // uint256 hash — never displayed raw; used for /targets/[id] routing
  targetURI: string;
  targetType: string; // onchain enum, unreliable — fall back to client-side targetKind()
  created: string;
  taggingRecordCount: string;
  targetDataObservationCount: string;
  targetDataObservations: ObservationDisplayData[];
}

interface TargetsQueryResult {
  targets: Array<TargetData & ObservationRankWindows>;
}

// Compact citation row for the detail page's "records that cite this target"
// section. Lighter than TaggingRecordData — we don't need cost / sponsor /
// operation history here, just the citation grammar (who tagged with what via
// which channel, plus the latest-operation action for the verb).
export interface TargetCitationRecord {
  id: string;
  recordType: string;
  timestamp: string;
  channel: { id: string; name: string };
  taggerUser: { id: string };
  tags: Array<{ id: string; displayVersion: string }>;
  operations: Array<{ action: string | null }>;
}

export interface TargetDetailData extends Omit<TargetData, "targetDataObservations"> {
  /** Detail window: newest-first, raw payload bytes included for inspection. */
  targetDataObservations: ObservationDetailData[];
  taggingRecords: TargetCitationRecord[];
  /**
   * The earliest record citing this target (0 or 1 entries). Its tagger is who
   * brought the target in; Target.createdBy is always the ETS Core proxy.
   */
  firstTaggingRecord: Array<{ taggerUser: { id: string } }>;
}

interface TargetDetailQueryResult {
  target: (TargetDetailData & ObservationRankWindows<ObservationDetailData>) | null;
}

/**
 * Fetch a single Target with its observation window (full provenance + raw
 * payload bytes, newest-first) and the newest-first list of records that cite
 * it (via the derivedFrom backref), plus the earliest citing record's tagger
 * for the "First tagged by" row. Used by /targets/[id].
 */
export async function fetchTarget(id: string, recordLimit = 50): Promise<TargetDetailData | null> {
  const result = await query<TargetDetailQueryResult>(
    `
    query Target($id: ID!, $recordLimit: Int!) {
      target(id: $id) {
        id
        targetURI
        targetType
        created
        taggingRecordCount
        targetDataObservationCount
        targetDataObservations(first: ${OBSERVATION_DETAIL_WINDOW}, orderBy: blockNumber, orderDirection: desc) {
          ...ObsDetailFields
        }
        ${rankWindows("...ObsDetailFields")}
        taggingRecords(first: $recordLimit, orderBy: timestamp, orderDirection: desc) {
          id
          recordType
          timestamp
          channel { id name }
          taggerUser { id }
          tags { id displayVersion }
          operations(first: 1, orderBy: timestamp, orderDirection: desc) { action }
        }
        firstTaggingRecord: taggingRecords(first: 1, orderBy: timestamp, orderDirection: asc) {
          taggerUser { id }
        }
      }
    }
    ${OBSERVATION_DETAIL_FRAGMENT}
    `,
    { id, recordLimit },
  );
  return result.target ? normalizeTargetWindows(result.target) : null;
}

/**
 * Fetch targets, newest-first by default. Used by the /targets listing.
 */
export async function fetchTargets(
  first = 50,
  skip = 0,
  orderBy = "created",
  orderDirection = "desc",
): Promise<TargetData[]> {
  const result = await query<TargetsQueryResult>(
    `
    query Targets($first: Int!, $skip: Int!, $orderBy: Target_orderBy!, $orderDirection: OrderDirection!) {
      targets(
        first: $first
        skip: $skip
        orderBy: $orderBy
        orderDirection: $orderDirection
      ) {
        id
        targetURI
        targetType
        created
        taggingRecordCount
        targetDataObservationCount
        targetDataObservations(first: ${OBSERVATION_CARD_WINDOW}, orderBy: blockNumber, orderDirection: desc) {
          ...ObsFields
        }
        ${rankWindows("...ObsFields")}
      }
    }
    ${OBSERVATION_FRAGMENT}
    `,
    { first, skip, orderBy, orderDirection },
  );
  return result.targets.map(normalizeTargetWindows);
}

// ─── Fulltext search (launch search contract, schema `_Schema_` fulltext) ────

export interface ObservationSearchHit {
  id: string;
  title: string | null;
  target: { id: string; targetURI: string };
}

export interface TargetSearchHit {
  id: string;
  targetURI: string;
}

/**
 * Search targets through The Graph's fulltext surfaces: observation display
 * text (title/description of VALID observations) and Target.targetURI. The
 * `text` argument must already be sanitized into tsquery-safe syntax — see
 * lib/search.ts `fulltextExpression`.
 */
export async function searchTargetsFulltext(
  text: string,
  limit = 5,
): Promise<{ observations: ObservationSearchHit[]; targets: TargetSearchHit[] }> {
  const result = await query<{
    targetDataObservationSearch: ObservationSearchHit[];
    targetSearch: TargetSearchHit[];
  }>(
    `
    query SearchTargets($text: String!, $first: Int!) {
      targetDataObservationSearch(text: $text, first: $first) {
        id
        title
        target { id targetURI }
      }
      targetSearch(text: $text, first: $first) {
        id
        targetURI
      }
    }
    `,
    { text, first: limit },
  );
  return {
    observations: result.targetDataObservationSearch ?? [],
    targets: result.targetSearch ?? [],
  };
}

/** Targets whose targetURI equals `uri` (`exact`) and contains it, ignoring case (`partial`), up to `first` each. */
export async function findTargetsByUri(
  uri: string,
  first: number,
): Promise<{ exact: TargetSearchHit[]; partial: TargetSearchHit[] }> {
  return query<{ exact: TargetSearchHit[]; partial: TargetSearchHit[] }>(
    `
    query TargetByUri($uri: String!, $first: Int!) {
      exact: targets(where: { targetURI: $uri }, first: $first) { id targetURI }
      partial: targets(where: { targetURI_contains_nocase: $uri }, first: $first) { id targetURI }
    }
    `,
    { uri, first },
  );
}
