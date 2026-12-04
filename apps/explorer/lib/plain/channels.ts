/**
 * Channels (PLAIN-HTML.md §7, §8): the channels list, newest first by
 * first-seen time, and the channel page with its fields, the Channel API
 * policy the subgraph indexes, the tags published through it and its
 * tagging records.
 *
 * Capabilities are what the subgraph indexes (`acceptedAttributionModes`,
 * `provenanceTier`, `ChannelApiPolicy`). The live page's
 * `/api/internal/channel-capabilities` reads the off-chain Channel API, which
 * is not the indexed graph, so these pages do not call it.
 */

import { ownerHttpsLink } from "@/lib/url";
import type { AtomEntry } from "./atom";
import { CAPPED_FIRST, CAPPED_SHOWN, type EntityPageDefinition, cappedStatement } from "./entity";
import { bdi, booleanValue, endpointText, enumList, escapeHtml, metaText, timeElement, wrappingText } from "./html";
import { scanUrl } from "./http";
import { type TagRef, contractLink, rowHeader, tagList, userLink } from "./links";
import { META_SELECTION } from "./meta";
import { NETWORK, ON_ETS } from "./network";
import { DECLARED_LISTS, OBS_FIELDS_FRAGMENT, RECORD_SELECTION } from "./queries";
import { costValue, ethAmountValue } from "./record";
import type { ListDefinition } from "./views";

/** A channel as `CHANNELS_QUERY` selects it. */
export interface ChannelRow {
  id: string;
  name: string;
  url: string | null;
  description: string | null;
  owner: string;
  creator: string;
  firstSeen: string;
  tagsPublished: string;
  taggingRecordsPublished: string;
  tagsApplied: string;
  lockedByProtocol: boolean;
  pausedByOwner: boolean | null;
  acceptedAttributionModes: string[];
  provenanceTier: string;
  channelEarningsEth: string;
}

/** The Name cell and field: the channel's own text, else `none`. */
function nameText(name: string | null | undefined): string {
  return name?.trim() ? bdi(name) : "none";
}

/**
 * The URL cell and field (§7 "Channel URL and description"): the owner's
 * text in full, a link only when `ownerHttpsLink` passes it, else `none`.
 * The link text is the href, so the reader sees where it goes.
 */
export function channelUrlValue(url: string | null | undefined): string {
  if (!url?.trim()) return "none";
  const href = ownerHttpsLink(url);
  if (!href) return `<bdi dir="auto" translate="no">${endpointText(url)}</bdi>`;
  return `<a href="${escapeHtml(href)}" rel="external nofollow noopener" translate="no"><bdi dir="auto">${endpointText(url)}</bdi></a>`;
}

/** The Description cell and field: the owner's text, escaped, never markup; else `none`. */
export function channelDescriptionValue(description: string | null | undefined): string {
  return description?.trim() ? `<bdi dir="auto">${wrappingText(description)}</bdi>` : "none";
}

function channelRows(rows: readonly ChannelRow[]): string[][] {
  return rows.map((c) => [
    rowHeader("/channels", c.id.toLowerCase()),
    `<td>${nameText(c.name)}</td>`,
    `<td>${channelUrlValue(c.url)}</td>`,
    `<td>${channelDescriptionValue(c.description)}</td>`,
    `<td>${userLink(c.owner)}</td>`,
    `<td>${userLink(c.creator)}</td>`,
    `<td>${timeElement(Number(c.firstSeen), false)}</td>`,
    `<td>${escapeHtml(c.taggingRecordsPublished)}</td>`,
    `<td>${escapeHtml(c.tagsPublished)}</td>`,
    `<td>${escapeHtml(c.tagsApplied)}</td>`,
  ]);
}

/** §8.4 channels entry: title the name, else the address; the author is the creator. */
export function channelEntry(c: ChannelRow): AtomEntry {
  const id = c.id.toLowerCase();
  const creator = c.creator.toLowerCase();
  return {
    url: scanUrl(`/channels/${id}`),
    title: c.name?.trim() ? c.name : id,
    published: Number(c.firstSeen),
    updated: Number(c.firstSeen),
    author: { name: creator, uri: scanUrl(`/users/${creator}`) },
  };
}

const code = (text: string) => `<code translate="no">${escapeHtml(text)}</code>`;

/** The list's visible statement of who supplied the URL and description (§1.4); the channel page states it in each field's label. */
const OWNER_SET = "URL and description are set by the channel owner.";

const CHANNEL_COLUMNS = `<details>
<summary>What the columns mean</summary>
<dl>
<dt>Channel</dt><dd>The channel contract's address (${code("Channel.id")}). It opens the channel page.</dd>
<dt>Name</dt><dd>The channel's name (${code("name")}).</dd>
<dt>URL</dt><dd>The URL the channel owner set (${code("url")}). A link when it is an https URL.</dd>
<dt>Description</dt><dd>The description the channel owner set (${code("description")}).</dd>
<dt>Owner</dt><dd>The wallet that owns the channel contract (${code("owner")}).</dd>
<dt>Creator</dt><dd>The wallet that created the channel contract (${code("creator")}).</dd>
<dt>First seen</dt><dd>The channel's creation time (${code("firstSeen")}).</dd>
<dt>Records</dt><dd>Tagging records published through the channel (${code("taggingRecordsPublished")}).</dd>
<dt>Tags published</dt><dd>Tags created through the channel (${code("tagsPublished")}).</dd>
<dt>Tags applied</dt><dd>Tags applied in tagging records through the channel, lifetime (${code("tagsApplied")}).</dd>
</dl>
</details>`;

export const CHANNELS: ListDefinition<ChannelRow> = {
  path: "/channels",
  nav: "channels",
  declared: DECLARED_LISTS.channels,
  noun: "Channels",
  heading: "Channels",
  intro: `<p>Every channel the subgraph indexes. Newest first by first-seen time, 50 per page. Times are UTC.</p>\n<p>${OWNER_SET}</p>\n${CHANNEL_COLUMNS}`,
  columnSet: "channels",
  caption: "Channels, newest first",
  emptyCaption: "No channels",
  dataset: {
    name: `ETS channels, ${NETWORK.name}`,
    description: `Channels of the Ethereum Tag Service on ${NETWORK.name} (chain ${NETWORK.chainId}), as indexed by the ETS subgraph: the contracts through which tags and tagging records are published, with their owners and counts.`,
  },
  feedTitle: `Tagscan channels, ${NETWORK.name}`,
  renderRows: channelRows,
  atomEntry: channelEntry,
};

// ─── Channel page ───────────────────────────────────────────────────────────

/** The channel page's one subgraph request: the channel, its policy, tags, a records page and `_meta`. */
export const CHANNEL_PAGE_QUERY = `query ChannelPage($id: ID!, $first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  channel(id: $id) {
    id
    name
    url
    description
    owner
    creator
    firstSeen
    lockedByProtocol
    pausedByOwner
    acceptedAttributionModes
    provenanceTier
    taggingRecordsPublished
    taggingRecordTxns
    tagsPublished
    tagsApplied
    tagsRemoved
    taggingRecordsFeeSponsored
    totalProtocolFeesSponsoredWei
    channelEarningsEth
  }
  channelApiPolicy(id: $id) {
    policyAddress
    apiEnabled
    fundingModes
    attributionModes
    signerCount
    routerSubmitterCount
    lifetimeRequests
    currentPolicyRevision
  }
  tags(first: ${CAPPED_FIRST}, where: { channel: $id }, orderBy: timestamp, orderDirection: desc) {
    id displayVersion status coinAddress
  }
  taggingRecords(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    ${RECORD_SELECTION}
  }
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

export interface ChannelDetail {
  id: string;
  name: string;
  url: string | null;
  description: string | null;
  owner: string;
  creator: string;
  firstSeen: string;
  lockedByProtocol: boolean;
  pausedByOwner: boolean | null;
  acceptedAttributionModes: string[];
  provenanceTier: string;
  taggingRecordsPublished: string;
  taggingRecordTxns: string;
  tagsPublished: string;
  tagsApplied: string;
  tagsRemoved: string;
  taggingRecordsFeeSponsored: string;
  totalProtocolFeesSponsoredWei: string;
  channelEarningsEth: string;
}

export interface ChannelApiPolicy {
  policyAddress: string;
  apiEnabled: boolean;
  fundingModes: string[];
  attributionModes: string[];
  signerCount: string;
  routerSubmitterCount: string;
  lifetimeRequests: string;
  currentPolicyRevision: string;
}

const field = (dt: string, dd: string) => `<dt>${dt}</dt><dd>${dd}</dd>`;

function channelFields(c: ChannelDetail): string {
  return `<dl>
${[
  field("Name", nameText(c.name)),
  field("URL (set by channel owner)", channelUrlValue(c.url)),
  field("Description (set by channel owner)", channelDescriptionValue(c.description)),
  field("Address", contractLink(c.id)),
  field("Owner", userLink(c.owner)),
  field("Creator", userLink(c.creator)),
  field("First seen", timeElement(Number(c.firstSeen))),
  field("Locked by protocol", booleanValue(c.lockedByProtocol)),
  field("Paused by owner", booleanValue(c.pausedByOwner)),
  field("Provenance tier", enumList([c.provenanceTier])),
  field("Accepted attribution modes", enumList(c.acceptedAttributionModes)),
  field("Tagging records published", escapeHtml(c.taggingRecordsPublished)),
  field("Tagging record transactions", escapeHtml(c.taggingRecordTxns)),
  field("Tags published", escapeHtml(c.tagsPublished)),
  field("Tags applied", escapeHtml(c.tagsApplied)),
  field("Tags removed", escapeHtml(c.tagsRemoved)),
  field("Operations fee-sponsored", escapeHtml(c.taggingRecordsFeeSponsored)),
  field("Protocol fees sponsored", costValue(c.totalProtocolFeesSponsoredWei)),
  field(`Channel earnings (${code("channelEarningsEth")})`, ethAmountValue(c.channelEarningsEth)),
].join("\n")}
</dl>`;
}

function policySection(policy: ChannelApiPolicy | null): string {
  const body = policy
    ? `<p>From the subgraph's ${code("ChannelApiPolicy")} entity for this channel.</p>
<dl>
${[
  field("Policy contract", contractLink(policy.policyAddress)),
  field("API enabled", booleanValue(policy.apiEnabled)),
  field("Funding modes", enumList(policy.fundingModes)),
  field("Attribution modes", enumList(policy.attributionModes)),
  field("Authorized signers", escapeHtml(policy.signerCount)),
  field("Router submitters", escapeHtml(policy.routerSubmitterCount)),
  field("Lifetime requests", escapeHtml(policy.lifetimeRequests)),
  field("Policy revision", escapeHtml(policy.currentPolicyRevision)),
].join("\n")}
</dl>`
    : "<p>None indexed.</p>";
  return `<section>\n<h2>Channel API policy</h2>\n${body}\n</section>`;
}

function tagsSection(tags: readonly TagRef[]): string {
  const statement = cappedStatement(
    tags.length,
    { one: "tag published through this channel", other: "tags published through this channel" },
    "newest first by creation time",
  );
  const list = tags.length ? `\n<p>${tagList(tags.slice(0, CAPPED_SHOWN))}</p>` : "";
  return `<section>\n<h2>Tags published</h2>\n<p>${statement}</p>${list}\n</section>`;
}

export const CHANNEL_PAGE: EntityPageDefinition<ChannelDetail> = {
  path: "/channels",
  nav: "channels",
  idFormat: "address",
  noun: "channel",
  query: CHANNEL_PAGE_QUERY,
  entityField: "channel",
  recordScope: (id) => ({ channel: id }),
  recordsCaption: "Tagging records through this channel, newest first",
  render({ entity: c, data, recordsTable }) {
    const named = c.name?.trim();
    const display = named ? bdi(c.name) : code(c.id);
    const metaName = metaText(c.name);
    return {
      title: `Channel ${metaName || c.id}`,
      // §5.5: the address and counts first; the name is user text and comes last.
      description: `Channel ${c.id} ${ON_ETS}. Tagging records published: ${c.taggingRecordsPublished}. Tags published: ${c.tagsPublished}.${metaName ? ` Name: ${metaName}` : ""}`,
      main: [
        `<h1>Channel ${display}</h1>`,
        channelFields(c),
        policySection((data.channelApiPolicy as ChannelApiPolicy | null) ?? null),
        tagsSection((data.tags as TagRef[]) ?? []),
        `<section>
<h2>Tagging records</h2>
<p>All tagging records published through this channel. Newest first by creation time, 50 per page. Times are UTC.</p>
<p>Highlighted tags are tokenized.</p>
${recordsTable}
</section>`,
      ].join("\n"),
    };
  },
};
