const TERM_SLUGS = [
  "tagging-record",
  "tag",
  "target",
  "channel",
  "tagger",
  "attribution-mode",
  "tokenized",
  "registered",
  "tag-coin",
  "sponsor-roles",
  "operation",
  "volume",
  "pool",
  "provenance",
  "onchain",
  "settlement-payer",
  "tagging-revenue",
  "trading-revenue",
  "record-type",
  "record-cost",
  "target-kind",
  "tag-trading-revenue",
  "channel-earnings",
  "target-data-observation",
] as const;

const PANEL_KEYS = [
  "dashboard-activity",
  "dashboard-new-tags",
  "tag-detail-header",
  "channel-detail-header",
  "record-detail-header",
  "target-detail-header",
  "user-detail-header",
  "activity-table",
  "tags-table",
  "channels-table",
  "targets-table",
  "users-table",
] as const;

const EMPTY_STATE_KEYS = [
  "activity-empty",
  "tags-empty",
  "channels-empty",
  "records-empty",
  "targets-empty",
  "users-empty",
  "tag-no-records",
  "channel-no-records",
  "user-no-records",
  "search-no-results",
] as const;

const SIBLING_COPY_KEYS = [
  "record-card-consent-seal",
  "tag-card-tokenized-state",
  "target-card-onchain",
  "record-detail-operation-history",
] as const;

export type TermSlug = (typeof TERM_SLUGS)[number];

export type TermEntry = {
  slug: TermSlug;
  label: string;
  short: string;
  long: string;
  docPath: string;
  related?: TermSlug[];
};

export type PanelKey = (typeof PANEL_KEYS)[number];

export type PanelCopy = {
  key: PanelKey;
  title: string;
  intro: string;
};

export type EmptyStateKey = (typeof EMPTY_STATE_KEYS)[number];

export type EmptyStateCopy = {
  key: EmptyStateKey;
  headline: string;
  body: string;
  cta?: {
    label: string;
    href: string;
  };
};

export type SiblingCopyKey = (typeof SIBLING_COPY_KEYS)[number];

export type SiblingCopy = {
  key: SiblingCopyKey;
  title: string;
  body: string;
};

function hasOwnKey<T extends object>(record: T, key: PropertyKey): key is keyof T {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function term(slug: TermSlug, label: string, short: string, long: string, related: TermSlug[]): TermEntry {
  return {
    slug,
    label,
    short,
    long,
    docPath: `/docs/concepts/${slug}`,
    related,
  };
}

function panel(key: PanelKey, title: string, intro: string): PanelCopy {
  return { key, title, intro };
}

function emptyState(key: EmptyStateKey, headline: string, body: string, cta?: EmptyStateCopy["cta"]): EmptyStateCopy {
  return { key, headline, body, cta };
}

function siblingExplainer(key: SiblingCopyKey, title: string, body: string): SiblingCopy {
  return { key, title, body };
}

export const terms: Record<TermSlug, TermEntry> = {
  "tagging-record": term(
    "tagging-record",
    "Tagging record",
    "A tagging record is the onchain citation that says who tagged which target, with which tags, in which channel.",
    "A tagging record binds one or more tags to one target. It records the tagger, channel, timestamp, attribution mode, and sponsor roles needed to audit the write. Treat it like a protocol citation, not a social post. The chain is the source of truth; target-data observations only make the target easier to read.",
    ["tag", "target", "channel", "tagger", "attribution-mode", "sponsor-roles"],
  ),
  tag: term(
    "tag",
    "Tag",
    "A tag is the canonical onchain registry entry for a hashtag string.",
    "A tag is created once and reused across tagging records. It is not an NFT collectible; it is a registry entry for a unique hashtag string with creator and channel provenance. Over time, the tag accumulates usage across targets and channels. A tag can later have a separate ERC-20 TAG coin attached to it.",
    ["tagging-record", "registered", "tag-coin", "tokenized"],
  ),
  target: term(
    "target",
    "Target",
    "A target is the URI, address, or asset that a tagging record points to.",
    "Targets are the objects being cited by tags. The protocol stores the target URI and nothing else — titles, descriptions, and images come from immutable target-data observations that producers publish with their tagging transactions. Conflicting observations coexist; Tagscan picks one to display by a fixed rule and labels its provenance. The raw target URI remains the verifiable reference.",
    ["tagging-record", "target-data-observation", "onchain", "provenance"],
  ),
  channel: term(
    "channel",
    "Channel",
    "A channel is the app or operator context that submitted a tagging record to ETS.",
    "Channels are applications built on top of the ETS primitive. They decide how users create tags, which attribution modes they accept, and how requests are relayed. The protocol records the channel so readers know where the write entered ETS. Channel policy is context, not a judgment by the protocol.",
    ["tagging-record", "attribution-mode", "sponsor-roles"],
  ),
  tagger: term(
    "tagger",
    "Tagger",
    "The tagger is the participant credited with applying tags to a target.",
    "A tagger may sign directly, delegate authority, or be asserted by a channel depending on the attribution mode. Tagscan shows the tagger as a protocol fact, alongside the evidence strength for how that identity was supplied. The tagger is separate from whoever paid gas or fees. This separation keeps authorship and payment auditable.",
    ["attribution-mode", "sponsor-roles", "settlement-payer"],
  ),
  "attribution-mode": term(
    "attribution-mode",
    "Attribution mode",
    "Attribution mode states how strongly ETS can verify the credited tagger for a record.",
    "ETS distinguishes asserted, delegated, self, and implicit-self attribution. Asserted means the channel names the tagger; delegated means the tagger pre-authorized the channel; self means the tagger signed the exact request; implicit-self means the tagger submitted directly. The protocol records the mode so consumers can evaluate consent strength. It does not moralize the channel's policy choice.",
    ["tagger", "channel", "provenance", "tagging-record"],
  ),
  tokenized: term(
    "tokenized",
    "Tokenized",
    "Tokenized means a registered tag has an attached ERC-20 TAG coin address.",
    "A tag can exist before it has a TAG coin. When tokenized, the tag has a Clanker ERC-20 coin associated with it and Tagscan can link to the coin surface. Tokenized status is distinct from tag registration. Current minting is user-initiated through channel flows, not an automatic promotion claim.",
    ["registered", "tag-coin", "pool", "volume"],
  ),
  registered: term(
    "registered",
    "Registered",
    "Registered means the tag string exists in the ETS tag registry.",
    "Registration creates the canonical tag entry for a hashtag string. It records creator, channel, timestamp, and normalized forms such as display and machine names. Registration is not an NFT mint and does not imply a TAG coin exists yet. A registered tag can still be used in tagging records.",
    ["tag", "tokenized", "tagging-record"],
  ),
  "tag-coin": term(
    "tag-coin",
    "TAG coin",
    "A TAG coin is the ERC-20 token attached to a tokenized tag.",
    "TAG coins are separate from the underlying tag registry entry. They are deployed through the protocol's Clanker integration and use ERC-20 semantics because tag value comes from shared usage, not one-owner collectibility. Tagscan shows the coin address and trading surface when present. The tag remains the canonical hashtag entry either way.",
    ["tag", "tokenized", "volume", "pool"],
  ),
  "sponsor-roles": term(
    "sponsor-roles",
    "Sponsor roles",
    "Sponsor roles identify who paid each part of a tagging request.",
    "ETS separates payment facts from authorship facts. Gas sponsor means the account that paid network gas; fee sponsor means the account whose balance funded the ETS tagging fee; settlement payer means the economic payer when that differs from the fee sponsor. A single address can fill multiple roles. Showing roles separately keeps payment provenance auditable.",
    ["tagger", "settlement-payer", "provenance", "operation"],
  ),
  operation: term(
    "operation",
    "Operation",
    "An operation is a recorded create, append, replace, or remove action on a tagging record.",
    "A tagging record can change after creation. Each operation carries its own action, timestamp, transaction, attribution mode, and sponsor facts. Tagscan renders operation history chronologically so readers can audit how the citation changed. The latest operation drives the compact lifecycle label.",
    ["tagging-record", "attribution-mode", "sponsor-roles"],
  ),
  volume: term(
    "volume",
    "Volume",
    "Volume is the amount of ETH traded for a TAG coin.",
    "Volume belongs to the TAG coin market, not to tag usage count. It reflects swaps reported for the coin after tokenization. A tag can have high usage and no trading volume if it has not been tokenized. Tagscan keeps volume separate from times applied so protocol activity and market activity are not confused.",
    ["tag-coin", "tokenized", "pool"],
  ),
  pool: term(
    "pool",
    "Pool",
    "A pool is the Uniswap liquidity venue for a tokenized tag's TAG coin.",
    "When a TAG coin has trading liquidity, the pool identifies where swaps occur. The pool is market infrastructure around the coin, not the tag registry entry itself. It may be absent for registered tags and early tokenized tags. Tagscan surfaces it only when indexed data provides a pool id.",
    ["tag-coin", "tokenized", "volume"],
  ),
  provenance: term(
    "provenance",
    "Provenance",
    "Provenance is the audit trail for who tagged what, how, where, when, and who paid.",
    "Provenance is the main reason ETS exists. A tagging record is valuable because its authorship, consent strength, channel, target, tags, sponsor roles, and transaction can be checked independently. Tagscan should make those facts legible without turning them into a moral score. Strong provenance means a reader can inspect the evidence, not merely trust the interface.",
    ["tagging-record", "attribution-mode", "sponsor-roles", "onchain"],
  ),
  onchain: term(
    "onchain",
    "Onchain",
    "Onchain means the fact is recorded by the ETS contracts on Base, not only inferred by Tagscan.",
    "Onchain facts include records, tags, channels, operations, attribution modes, sponsor roles, transactions, and target-data observations. Being onchain does not make a value true: an observation's title or image is a producer assertion with verifiable provenance, not a protocol-verified fact. When in doubt, verify the transaction or contract state.",
    ["provenance", "tagging-record", "target", "target-data-observation"],
  ),
  "settlement-payer": term(
    "settlement-payer",
    "Settlement payer",
    "Settlement payer is the participant economically funding a request when that differs from the direct fee sponsor.",
    "Settlement payer answers a payment question, not an authorship question. In router-funded flows, a channel may be the fee sponsor while another participant is the intended payer. ETS keeps that role separate from gas sponsor and fee sponsor so payment provenance remains precise. Some explorer surfaces may show only the roles currently indexed for that view.",
    ["sponsor-roles", "tagger", "operation"],
  ),
  "tagging-revenue": term(
    "tagging-revenue",
    "Tagging revenue",
    "Cumulative ETS protocol fees collected from tagging records. Paid by channels on every applyTags call.",
    "Each tagging record carries a protocol fee charged to the channel that submitted it. Today the fee is a flat per-tag amount set on the ETS contract; the planned formula tracks gas plus operational overhead plus a margin so the protocol earns its fully loaded cost. Channels pay the fee directly; sponsorship arrangements may forward the cost to the tagger. 100% of tagging revenue accrues to the protocol and is not split with channels, creators, or minters.",
    ["tagging-record", "channel", "sponsor-roles"],
  ),
  "trading-revenue": term(
    "trading-revenue",
    "Trading revenue",
    "Cumulative LP fees from TAG coin swaps, before the four-way reward-slot split.",
    "When a tag is tokenized into a TAG coin on Clanker, every swap on its pool generates LP fees. The reward-slot configuration on the ETS token contract splits those fees on each auto-claim between four roles: tag creator, coin minter, channel operator, and protocol. This total is the gross trading-fee revenue before distribution; the four earnings buckets sum to this number. Trade prices and volumes themselves are not indexed by ETS.",
    ["tokenized", "tag-coin", "channel"],
  ),
  "record-type": term(
    "record-type",
    "Record type",
    "A required string each tagging record carries. Channels choose the vocabulary; ETS doesn't constrain it.",
    "Record type is a required field on every tagging record. ETS doesn't define a fixed enum — channels supply any string they want ('bookmark', 'TAG', 'curation', etc.) so they can categorize their own records however suits their app. The flexibility is intentional, giving each channel its own categorization layer on top of the protocol primitive. The sentinel 'unknown' is the convention when no meaningful value is supplied, and renders as blank in the column.",
    ["tagging-record", "channel"],
  ),
  "record-cost": term(
    "record-cost",
    "Record cost",
    "On-chain gas from the record's creation transaction plus the ETS protocol fees (tagging fee and target-data fee) for its latest operation, in ETH.",
    "Cost sums amounts measured at different points. The gas is what the chain charged to broadcast the record's creation transaction (read once from that receipt and not re-measured for later edits). The protocol fees are for the record's latest operation: the tagging fee is a flat amount per new tag (planned formula in PROTOCOL-ECONOMICS.md), and the target-data fee is a flat amount for an input that carried target data. A removal adds no tags, so it carries no tagging fee; it pays the target-data fee only when it carried target data. Because gas is fixed at create while the fees track the latest operation, this is not a single-operation total. The record detail page shows the creation gas and the record's protocol fees summed over all its operations (tagging fees, target-data fees, and both together), and lists each operation's fees in its history. It shows no grand total: gas for later operations is not recorded.",
    ["tagging-record", "operation"],
  ),
  "target-kind": term(
    "target-kind",
    "Target kind",
    "An explorer-derived classification of a target based on its URI shape — `account`, `media`, or `link`. Not a protocol field.",
    "ETS targets onchain are just URIs — the protocol does not classify them. Tagscan derives a coarse 'kind' from the URI shape so the citation grammar has a visible shape vocabulary: account (bare address / CAIP-10 / ENS) gets a diamond frame, media (NFT asset id, or any target whose displayed observation carries an image) gets a solid square frame with the preview, link (everything else) gets a dashed-square frame with a globe glyph. The classification is a display aid for scanning — for verification, read the URI itself.",
    ["target", "target-data-observation", "onchain"],
  ),
  "tag-trading-revenue": term(
    "tag-trading-revenue",
    "Tag trading revenue",
    "Gross LP fees this tag's coin has generated on Clanker, before the four-way reward-slot split. Registered-only tags show 0.",
    "When a tag is tokenized into a TAG coin on Clanker, every swap on its pool generates LP fees. Tagscan sums those fees per tag from ClankerLpLocker's ClaimedRewards events. The number shown is the GROSS — before distribution to the four reward slots (creator, minter, channel, protocol — currently 20/20/20/40). Registered-only tags have no coin and therefore no LP fees. Trade prices and volumes themselves are not indexed by ETS.",
    ["tokenized", "tag-coin", "trading-revenue"],
  ),
  "target-data-observation": term(
    "target-data-observation",
    "Target-data observation",
    "An immutable onchain assertion a producer published about a target — title, description, image — with full provenance.",
    "A tagging input can carry target data. Each submission is kept forever as a separate observation recording who asserted it (the tagger), through which channel, with what evidence of identity (attribution mode), when, and in which transaction. Conflicting observations coexist — none is canonical truth. Tagscan picks which one to display with a fixed, consumer-side rule: strongest attribution first, then newest block, then highest log index. Every displayed value stays labeled with its provenance, and all observations — including malformed ones — remain inspectable down to the raw bytes.",
    ["target", "tagger", "channel", "attribution-mode", "provenance", "onchain"],
  ),
  "channel-earnings": term(
    "channel-earnings",
    "Channel earnings",
    "The channel's own share of TAG coin trading fees — its CHANNEL-role slice (currently 20%) of LP fees on coins of tags published through it. Not the gross.",
    "When a tag published through this channel is tokenized and its TAG coin trades, the LP fees are split four ways (creator, minter, channel, protocol — currently 20/20/20/40). This figure is the channel's slice only, summed across all such coins — the channel's actual earnings, not the gross before the split. Tagging fees are separate and accrue entirely to the protocol, so they are not included here.",
    ["trading-revenue", "tag-coin", "channel"],
  ),
};

export const panels: Record<PanelKey, PanelCopy> = {
  "dashboard-activity": panel(
    "dashboard-activity",
    "Latest tagging records",
    "Recent tagging records read as citations: who tagged which target, with which tags, through which channel.",
  ),
  "dashboard-new-tags": panel(
    "dashboard-new-tags",
    "New tags",
    "The most recently registered tags, newest first, with the account that created each one.",
  ),
  "tag-detail-header": panel(
    "tag-detail-header",
    "Tag registry entry",
    "This page shows one canonical tag string, its registration provenance, tokenization state, and the records that used it.",
  ),
  "channel-detail-header": panel(
    "channel-detail-header",
    "Channel context",
    "A channel is the app or operator path that wrote records into ETS. Its policy and activity explain where records came from.",
  ),
  "record-detail-header": panel(
    "record-detail-header",
    "Record citation",
    "This is the full citation for one tagging record: tagger, channel, target, tags, sponsor roles, transaction, and operation history.",
  ),
  "user-detail-header": panel(
    "user-detail-header",
    "User profile",
    "An address that has participated in ETS — as a tagger, a tag creator, or a channel owner. This page shows its activity, earnings, and the records, tags, and channels attributed to it.",
  ),
  "activity-table": panel(
    "activity-table",
    "Tagging activity",
    "Each row is a tagging record: an onchain citation of who tagged which target, with which tags, via which channel. Click a record id to open its full provenance trail and operation history. Showing the latest 50, newest first.",
  ),
  "tags-table": panel(
    "tags-table",
    "Tags",
    "Each row is a tag — a canonical onchain registry entry for a hashtag string, not an NFT. Tags begin life registered-only; anyone can tokenize a tag into an ERC-20 TAG coin on Clanker through t4.ag, so the registered → tokenized split here is a state, not a tier. Use the filter to scope the view. Showing the latest 100, newest first.",
  ),
  "channels-table": panel(
    "channels-table",
    "Channels",
    "A channel is an application or operator that writes tagging records into ETS — the protocol surface where records entered. Each row shows the channel's published-records and tag activity, its provenance tier (the attribution floor it accepts), the owner, and current status. Sorted by tagging records by default. Showing the top 100.",
  ),
  "targets-table": panel(
    "targets-table",
    "Targets",
    "A target is the URI a tagging record points at — the citation's referent. Each row aggregates every record that cites this target across all channels. Click a target to open its full provenance and the records that cite it. Showing the most recently created targets.",
  ),
  "target-detail-header": panel(
    "target-detail-header",
    "Target",
    "Targets are the URIs tagging records cite. This page shows the indexed target's identity, every target-data observation producers have published about it, and every tagging record that cites it across all channels.",
  ),
  "users-table": panel(
    "users-table",
    "Users",
    "A user is an address that has participated in ETS — either as a tagger writing tagging records or as a tag creator registering new hashtag entries. Ranked by total activity (records created + tags created) by default. Showing the top 50.",
  ),
};

export const emptyStates: Record<EmptyStateKey, EmptyStateCopy> = {
  "activity-empty": emptyState(
    "activity-empty",
    "No tagging records indexed yet",
    "When channels publish ETS writes, each record will appear here with target, tags, channel, and provenance.",
  ),
  "tags-empty": emptyState(
    "tags-empty",
    "No tags registered yet",
    "Registered tags are canonical hashtag entries. Once the registry has activity, this view will show status, creator, usage, and tokenization state.",
  ),
  "channels-empty": emptyState(
    "channels-empty",
    "No channels indexed yet",
    "Channels are the applications and operators that write records into ETS. They will appear here after the subgraph indexes channel activity.",
  ),
  "users-empty": emptyState(
    "users-empty",
    "No users indexed yet",
    "Users appear here once an address has either tagged a target or registered a tag through ETS. Until the subgraph indexes that activity, this view stays empty.",
  ),
  "records-empty": emptyState(
    "records-empty",
    "No records for this view",
    "This view only lists matching tagging records. Change filters or return to the activity feed to inspect all indexed writes.",
    { label: "View activity", href: "/activity" },
  ),
  "targets-empty": emptyState(
    "targets-empty",
    "No targets indexed yet",
    "Targets are the URIs tagging records point at. They appear here as soon as the first record cites them. Until then, this view stays empty.",
  ),
  "tag-no-records": emptyState(
    "tag-no-records",
    "This tag has no records yet",
    "The tag is registered, but no indexed tagging record currently applies it to a target.",
  ),
  "channel-no-records": emptyState(
    "channel-no-records",
    "This channel has no records yet",
    "The channel exists, but the subgraph has not indexed tagging records submitted through it.",
  ),
  "user-no-records": emptyState(
    "user-no-records",
    "This user has no records yet",
    "No indexed tagging records currently credit this address as the tagger.",
  ),
  "search-no-results": emptyState(
    "search-no-results",
    "No matching results",
    "Search checks indexed tags, channels, users, target URIs, and target-data observation text. Try a full address, tag id, target URI, or words from an observation title.",
    { label: "Clear search", href: "/" },
  ),
};

export const siblingExplainers: Record<SiblingCopyKey, SiblingCopy> = {
  "record-card-consent-seal": siblingExplainer(
    "record-card-consent-seal",
    "Why this seal matters",
    "The seal marks the record as a verifiable protocol citation. Open it to inspect consent strength, sponsor roles, transaction, and the facts behind the compact row.",
  ),
  "tag-card-tokenized-state": siblingExplainer(
    "tag-card-tokenized-state",
    "Registered vs tokenized",
    "Registered means the tag string exists in ETS. Tokenized means that same tag also has an ERC-20 TAG coin attached.",
  ),
  "target-card-onchain": siblingExplainer(
    "target-card-onchain",
    "Raw target first",
    "The target URI is the onchain reference. Titles and images are producer-asserted target-data observations shown with their provenance; the raw URI is what the record actually cites.",
  ),
  "record-detail-operation-history": siblingExplainer(
    "record-detail-operation-history",
    "Why operations are listed",
    "A record can be created and later updated or have tags removed. Operation history shows each transaction so the citation can be audited over time.",
  ),
};

export function getTerm(slug: string): TermEntry | null {
  return hasOwnKey(terms, slug) ? terms[slug] : null;
}

export function getPanel(key: string): PanelCopy | null {
  return hasOwnKey(panels, key) ? panels[key] : null;
}

export function getEmptyState(key: string): EmptyStateCopy | null {
  return hasOwnKey(emptyStates, key) ? emptyStates[key] : null;
}

export function getSibling(key: string): SiblingCopy | null {
  return hasOwnKey(siblingExplainers, key) ? siblingExplainers[key] : null;
}

export function listTerms(): TermEntry[] {
  return Object.values(terms);
}
