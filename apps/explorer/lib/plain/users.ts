/**
 * Users (PLAIN-HTML.md §7, §8): the users list, newest first by first-seen
 * time, and the user page with the address's fields and roles, the tags it
 * created, the channels it owns and its tagging records as tagger.
 *
 * Role vocabulary: each role is one boolean the subgraph indexes on `User`,
 * named and defined from its schema description (`USER_ROLES`). The schema
 * also has `isAdministrator` and `isChannelAdmin`, but no mapping sets them
 * (`updateUserAdministratorRole` and `updateUserChannelAdminRole` in
 * `apps/data-api/src/entities/User.ts` have no caller), so they are not
 * roles here.
 */

import type { AtomEntry } from "./atom";
import { CAPPED_FIRST, CAPPED_SHOWN, type EntityPageDefinition, cappedStatement } from "./entity";
import { escapeHtml, timeElement } from "./html";
import { scanUrl } from "./http";
import { type TagRef, channelLink, contractLink, rowHeader, tagList } from "./links";
import { META_SELECTION } from "./meta";
import { NETWORK, ON_ETS } from "./network";
import { DECLARED_LISTS, OBS_FIELDS_FRAGMENT, RECORD_SELECTION } from "./queries";
import { costValue, ethAmountValue } from "./record";
import type { ListDefinition } from "./views";

export type RoleField = "isCreator" | "isTagger" | "isChannelOwner" | "isSponsor";

/** Each role: its `User` field, its label, and its definition from the schema description. */
export const USER_ROLES: ReadonlyArray<readonly [RoleField, string, string]> = [
  ["isCreator", "Creator", "has created at least one tag"],
  ["isTagger", "Tagger", "has created at least one tagging record"],
  ["isChannelOwner", "Channel owner", "owns at least one channel"],
  ["isSponsor", "Sponsor", "has sponsored at least one ETS operation, by paying its gas or its protocol fee"],
];

/** The labels of the roles a user holds, in `USER_ROLES` order, separated by `, `; `none` when it holds none. */
export function roleList(user: Partial<Record<RoleField, boolean>>): string {
  const held = USER_ROLES.filter(([fieldName]) => user[fieldName]).map(([, label]) => label);
  return held.length ? held.join(", ") : "none";
}

const code = (text: string) => `<code translate="no">${escapeHtml(text)}</code>`;

/** P4 role definitions, shared by the list and the user page. */
const ROLE_DEFINITIONS = USER_ROLES.map(
  ([fieldName, label, definition]) => `<dt>${label}</dt><dd>The address ${definition} (${code(fieldName)}).</dd>`,
).join("\n");

/** A user as `USERS_QUERY` selects it. */
export interface UserRow extends Record<RoleField, boolean> {
  id: string;
  firstSeen: string;
  lastActive: string;
  tagsCreated: string;
  taggingRecordsCreated: string;
  tagsApplied: string;
  channelsOwned: string;
  creatorEarningsEth: string;
}

function userRows(rows: readonly UserRow[]): string[][] {
  return rows.map((u) => [
    rowHeader("/users", u.id.toLowerCase()),
    `<td>${timeElement(Number(u.firstSeen), false)}</td>`,
    `<td>${timeElement(Number(u.lastActive), false)}</td>`,
    `<td>${roleList(u)}</td>`,
    `<td>${escapeHtml(u.taggingRecordsCreated)}</td>`,
    `<td>${escapeHtml(u.tagsCreated)}</td>`,
    `<td>${escapeHtml(u.tagsApplied)}</td>`,
    `<td>${escapeHtml(u.channelsOwned)}</td>`,
  ]);
}

/** §8.4 users entry: title the address; updated is `lastActive`; the feed author stands for the entry. */
export function userEntry(u: UserRow): AtomEntry {
  const id = u.id.toLowerCase();
  return {
    url: scanUrl(`/users/${id}`),
    title: id,
    published: Number(u.firstSeen),
    updated: Number(u.lastActive),
  };
}

const USER_COLUMNS = `<details>
<summary>What the columns mean</summary>
<dl>
<dt>User</dt><dd>An address the subgraph has seen in any capacity (${code("User.id")}). It opens the user page.</dd>
<dt>First seen</dt><dd>The first time the address was seen (${code("firstSeen")}).</dd>
<dt>Last active</dt><dd>The address's latest activity (${code("lastActive")}).</dd>
<dt>Roles</dt><dd>The roles below that the address holds; none when it holds none.</dd>
<dt>Records</dt><dd>Tagging records created (${code("taggingRecordsCreated")}).</dd>
<dt>Tags created</dt><dd>Tags created (${code("tagsCreated")}).</dd>
<dt>Tags applied</dt><dd>Tags applied in tagging records (${code("tagsApplied")}).</dd>
<dt>Channels owned</dt><dd>Channels owned (${code("channelsOwned")}).</dd>
</dl>
</details>
<details>
<summary>Roles</summary>
<dl>
${ROLE_DEFINITIONS}
</dl>
</details>`;

export const USERS: ListDefinition<UserRow> = {
  path: "/users",
  nav: "users",
  declared: DECLARED_LISTS.users,
  noun: "Users",
  heading: "Users",
  intro: `<p>Every address the subgraph indexes as a user. Newest first by first-seen time, 50 per page. Times are UTC.</p>\n${USER_COLUMNS}`,
  columnSet: "users",
  caption: "Users, newest first",
  emptyCaption: "No users",
  dataset: {
    name: `ETS users, ${NETWORK.name}`,
    description: `Addresses that took part in the Ethereum Tag Service on ${NETWORK.name} (chain ${NETWORK.chainId}), as indexed by the ETS subgraph: when each was first seen and last active, its roles and its counts.`,
  },
  feedTitle: `Tagscan users, ${NETWORK.name}`,
  renderRows: userRows,
  atomEntry: userEntry,
};

// ─── User page ──────────────────────────────────────────────────────────────

/** The user page's one subgraph request: the user, tags created, channels owned, a records page and `_meta`. */
export const USER_PAGE_QUERY = `query UserPage($id: ID!, $first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  user(id: $id) {
    id
    firstSeen
    lastActive
    isCreator
    isTagger
    isChannelOwner
    isSponsor
    taggingRecordsCreated
    taggingRecordTxns
    tagsCreated
    tagsApplied
    tagsRemoved
    channelsOwned
    channelsCreated
    tagCreationsSponsored
    taggingRecordsGasSponsored
    taggingRecordsFeeSponsored
    totalProtocolFeesSponsoredWei
    creatorEarningsEth
    minterEarningsEth
    channelEarningsEth
  }
  tags(first: ${CAPPED_FIRST}, where: { creatorUser: $id }, orderBy: timestamp, orderDirection: desc) {
    id displayVersion status coinAddress
  }
  channels(first: ${CAPPED_FIRST}, where: { owner: $id }, orderBy: firstSeen, orderDirection: desc) {
    id name
  }
  taggingRecords(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    ${RECORD_SELECTION}
  }
  ${META_SELECTION}
}

${OBS_FIELDS_FRAGMENT}`;

export interface UserDetail extends Record<RoleField, boolean> {
  id: string;
  firstSeen: string;
  lastActive: string;
  taggingRecordsCreated: string;
  taggingRecordTxns: string;
  tagsCreated: string;
  tagsApplied: string;
  tagsRemoved: string;
  channelsOwned: string;
  channelsCreated: string;
  tagCreationsSponsored: string;
  taggingRecordsGasSponsored: string;
  taggingRecordsFeeSponsored: string;
  totalProtocolFeesSponsoredWei: string;
  creatorEarningsEth: string;
  minterEarningsEth: string;
  channelEarningsEth: string;
}

const field = (dt: string, dd: string) => `<dt>${dt}</dt><dd>${dd}</dd>`;

function userFields(u: UserDetail): string {
  return `<dl>
${[
  field("Address", contractLink(u.id)),
  field("First seen", timeElement(Number(u.firstSeen))),
  field("Last active", timeElement(Number(u.lastActive))),
  field("Roles", roleList(u)),
  field("Tagging records created", escapeHtml(u.taggingRecordsCreated)),
  field("Tagging record transactions", escapeHtml(u.taggingRecordTxns)),
  field("Tags created", escapeHtml(u.tagsCreated)),
  field("Tags applied", escapeHtml(u.tagsApplied)),
  field("Tags removed", escapeHtml(u.tagsRemoved)),
  field("Channels owned", escapeHtml(u.channelsOwned)),
  field("Channels created", escapeHtml(u.channelsCreated)),
  field("Tag creations sponsored", escapeHtml(u.tagCreationsSponsored)),
  field("Operations gas-sponsored", escapeHtml(u.taggingRecordsGasSponsored)),
  field("Operations fee-sponsored", escapeHtml(u.taggingRecordsFeeSponsored)),
  field("Protocol fees sponsored", costValue(u.totalProtocolFeesSponsoredWei)),
  field(`Creator earnings (${code("creatorEarningsEth")})`, ethAmountValue(u.creatorEarningsEth)),
  field(`Minter earnings (${code("minterEarningsEth")})`, ethAmountValue(u.minterEarningsEth)),
  field(`Channel earnings (${code("channelEarningsEth")})`, ethAmountValue(u.channelEarningsEth)),
].join("\n")}
</dl>
<details>
<summary>Roles</summary>
<dl>
${ROLE_DEFINITIONS}
</dl>
</details>`;
}

function tagsSection(tags: readonly TagRef[]): string {
  const statement = cappedStatement(
    tags.length,
    { one: "tag this address created", other: "tags this address created" },
    "newest first by creation time",
  );
  const list = tags.length ? `\n<p>${tagList(tags.slice(0, CAPPED_SHOWN))}</p>` : "";
  return `<section>\n<h2>Tags created</h2>\n<p>${statement}</p>${list}\n<p>Tag ownership is not indexed.</p>\n</section>`;
}

function channelsSection(channels: ReadonlyArray<{ id: string; name: string }>): string {
  const statement = cappedStatement(
    channels.length,
    { one: "channel this address owns", other: "channels this address owns" },
    "newest first by first-seen time",
  );
  const list = channels.length ? `\n<p>${channels.slice(0, CAPPED_SHOWN).map(channelLink).join(", ")}</p>` : "";
  return `<section>\n<h2>Channels owned</h2>\n<p>${statement}</p>${list}\n</section>`;
}

export const USER_PAGE: EntityPageDefinition<UserDetail> = {
  path: "/users",
  nav: "users",
  idFormat: "address",
  noun: "user",
  query: USER_PAGE_QUERY,
  entityField: "user",
  recordScope: (id) => ({ taggerUser: id }),
  recordsCaption: "Tagging records by this tagger, newest first",
  render({ id, entity, data, recordsTable }) {
    return {
      title: `User ${id}`,
      description: `Address ${id} ${ON_ETS}. Roles: ${roleList(entity)}. Tagging records created: ${entity.taggingRecordsCreated}.`,
      main: [
        `<h1>User ${code(id)}</h1>`,
        userFields(entity),
        tagsSection((data.tags as TagRef[]) ?? []),
        channelsSection((data.channels as { id: string; name: string }[]) ?? []),
        `<section>
<h2>Tagging records</h2>
<p>All tagging records with this address as tagger. Newest first by creation time, 50 per page. Times are UTC.</p>
<p>Highlighted tags are tokenized.</p>
${recordsTable}
</section>`,
      ].join("\n"),
    };
  },
};
