import { GET as channelsAtomGET } from "@/app/channels.atom/route";
import { GET as channelsJsonGET } from "@/app/channels.json/route";
// @vitest-environment node
/**
 * Channels and users (PLAIN-HTML.md §7, §8): both lists with their four
 * views and cursor paging, and the channel and user pages with their exact
 * field markup, capped related lists, scoped record paging, the §4 308 for a
 * mixed-case address and the 404s for malformed and absent ones.
 */
import { GET as channelPageGET } from "@/app/channels/[address]/route";
import { GET as channelsGraphqlGET } from "@/app/channels/graphql/route";
import { GET as channelsGET } from "@/app/channels/route";
import { GET as usersAtomGET } from "@/app/users.atom/route";
import { GET as usersJsonGET } from "@/app/users.json/route";
import { GET as userPageGET } from "@/app/users/[address]/route";
import { GET as usersGraphqlGET } from "@/app/users/graphql/route";
import { GET as usersGET } from "@/app/users/route";
import type { ActivityRow } from "@/lib/plain/activity";
import type { ChannelRow } from "@/lib/plain/channels";
import { escapeHtml } from "@/lib/plain/html";
import { scanUrl } from "@/lib/plain/http";
import { CHANNELS_QUERY, USERS_QUERY } from "@/lib/plain/queries";
import { ethAmountValue, ethDecimalToWei } from "@/lib/plain/record";
import type { UserRow } from "@/lib/plain/users";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords, answer } from "./helpers/plain-list-subgraph";
import { HOSTILE, clientScripts, headTexts } from "./helpers/plain-scripts";

const CHANNEL = "0x2a847d17a9b144f186775afc3f73966310424629";
const USER = "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18";
const OTHER = "0x180e035b77881c5550f1dca583f0095b665be758";
const OWNER = "0xd0883ec0d40106dbf99bb457a2a97e81444df026";

const addr = (i: number) => `0x${(i * 2654435761).toString(16).padStart(40, "0").slice(-40)}`;

/** 130 channels in groups of seven sharing `firstSeen`, ids in mixed string order; the first is ETSChannel. */
const CHANNEL_ROWS: ChannelRow[] = Array.from({ length: 130 }, (_, i) => ({
  id: i === 0 ? CHANNEL : addr(i + 1),
  name: i === 0 ? "ETSChannel" : i === 1 ? "" : `Channel ${i}`,
  url: i === 0 ? "https://tagcaster.app" : null,
  description: i === 0 ? "Tag casts on Farcaster" : null,
  owner: OWNER,
  creator: OWNER,
  firstSeen: String(1795000000 + Math.floor(i / 7) * 60),
  tagsPublished: "4",
  taggingRecordsPublished: "2",
  tagsApplied: "5",
  lockedByProtocol: false,
  pausedByOwner: false,
  acceptedAttributionModes: ["DELEGATED", "SELF"],
  provenanceTier: "CONSENT_REQUIRED",
  channelEarningsEth: "0",
}));

const USER_ROWS: UserRow[] = Array.from({ length: 130 }, (_, i) => ({
  id: i === 0 ? USER : addr(i + 1),
  firstSeen: String(1795000000 + Math.floor(i / 7) * 60),
  lastActive: String(1795500000 + i),
  isCreator: i % 2 === 0,
  isTagger: true,
  isChannelOwner: false,
  isSponsor: i === 0,
  tagsCreated: "4",
  taggingRecordsCreated: "2",
  tagsApplied: "5",
  channelsOwned: "0",
  creatorEarningsEth: "0",
}));

/** 130 records by USER through CHANNEL, plus 10 by OTHER through another channel that scoping must exclude. */
const RECORDS: ActivityRow[] = [
  ...activityRecords(130),
  ...activityRecords(10).map((r, i) => ({
    ...r,
    id: `9${i}000000`,
    taggerUser: { id: OTHER },
    channel: { id: OTHER, name: "t4.ag" },
  })),
];
const SCOPED_ORDER = answer(
  RECORDS.filter((r) => r.channel.id === CHANNEL),
  "timestamp",
  { first: 1000, orderDirection: "desc", where: {} },
).map((r) => r.id);

const CHANNEL_DETAIL = {
  id: CHANNEL,
  name: "ETSChannel",
  url: "https://tagcaster.app" as string | null,
  description: "Tag casts on Farcaster" as string | null,
  owner: OWNER,
  creator: OWNER,
  firstSeen: "1795566216",
  lockedByProtocol: false,
  pausedByOwner: null,
  acceptedAttributionModes: ["DELEGATED", "SELF"],
  provenanceTier: "CONSENT_REQUIRED",
  taggingRecordsPublished: "130",
  taggingRecordTxns: "131",
  tagsPublished: "51",
  tagsApplied: "260",
  tagsRemoved: "0",
  taggingRecordsFeeSponsored: "2",
  totalProtocolFeesSponsoredWei: "600000000000000",
  channelEarningsEth: "0.0012",
};

const POLICY = {
  policyAddress: "0xAC23A4A7340CEE9E30E6B05023097B0FFEBCAAE9",
  apiEnabled: true,
  fundingModes: ["DIRECT", "SPONSORED", "ROUTER"],
  attributionModes: ["DELEGATED", "SELF"],
  signerCount: "1",
  routerSubmitterCount: "1",
  lifetimeRequests: "2",
  currentPolicyRevision: "7",
};

const USER_DETAIL = {
  id: USER,
  firstSeen: "1795566000",
  lastActive: "1795566352",
  isCreator: true,
  isTagger: true,
  isChannelOwner: false,
  isSponsor: true,
  taggingRecordsCreated: "130",
  taggingRecordTxns: "130",
  tagsCreated: "4",
  tagsApplied: "260",
  tagsRemoved: "0",
  channelsOwned: "0",
  channelsCreated: "0",
  tagCreationsSponsored: "1",
  taggingRecordsGasSponsored: "3",
  taggingRecordsFeeSponsored: "2",
  totalProtocolFeesSponsoredWei: "0",
  creatorEarningsEth: "0.000123456789012345678",
  minterEarningsEth: "0",
  channelEarningsEth: "2",
};

const TAGS_51 = Array.from({ length: 51 }, (_, i) => ({
  id: String(51 - i),
  displayVersion: `#t${51 - i}`,
  status: "REGISTERED",
  coinAddress: null,
}));
const USER_TAGS = [
  {
    id: "2",
    displayVersion: "#ethereum",
    status: "TOKENIZED",
    coinAddress: "0x5AD6F0AD81BB38DDC09EDBF7B817C476796E7A88",
  },
  { id: "1", displayVersion: "#ountlive", status: "REGISTERED", coinAddress: null },
];

type Vars = { id?: string; first: number; orderDirection: string; where: Record<string, unknown> };

/** The cursor part of an entity-scoped `where` (§8.5 `and: [scope, cursor]`), or `{}` on a first page. */
function cursorPart(where: Record<string, unknown>): Record<string, unknown> {
  return Array.isArray(where.and) ? (where.and[1] as Record<string, unknown>) : {};
}

let entities: { channel: unknown; user: unknown; owned: { id: string; name: string }[] };
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  entities = { channel: CHANNEL_DETAIL, user: USER_DETAIL, owned: [] };
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body)) as { query: string; variables?: Vars };
    if (!variables) return Response.json({ data: { _meta: META } });
    if (query.startsWith("query Channels(")) {
      return Response.json({ data: { channels: answer(CHANNEL_ROWS, "firstSeen", variables), _meta: META } });
    }
    if (query.startsWith("query Users(")) {
      return Response.json({ data: { users: answer(USER_ROWS, "firstSeen", variables), _meta: META } });
    }
    const scoped = (pick: (r: ActivityRow) => string) =>
      answer(
        RECORDS.filter((r) => pick(r) === variables.id),
        "timestamp",
        { ...variables, where: cursorPart(variables.where) },
      );
    if (query.startsWith("query ChannelPage(")) {
      expect(variables.where).toEqual(Array.isArray(variables.where.and) ? variables.where : { channel: variables.id });
      const known = variables.id === CHANNEL;
      return Response.json({
        data: {
          channel: known ? entities.channel : null,
          channelApiPolicy: known ? POLICY : null,
          tags: known ? TAGS_51 : [],
          taggingRecords: scoped((r) => r.channel.id),
          _meta: META,
        },
      });
    }
    if (query.startsWith("query UserPage(")) {
      const known = variables.id === USER;
      return Response.json({
        data: {
          user: known ? entities.user : null,
          tags: known ? USER_TAGS : [],
          channels: known ? entities.owned : [],
          taggingRecords: scoped((r) => r.taggerUser.id),
          _meta: META,
        },
      });
    }
    throw new Error(`unexpected query ${query.slice(0, 40)}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const at = (path: string, headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, { headers });
const params = (address: string) => ({ params: { address } });

function rowIds(html: string, path: string): string[] {
  return [...html.matchAll(new RegExp(`<th scope="row"><a href="[^"]*${path}/([0-9a-fx]+)"`, "g"))].map((m) => m[1]);
}

function linkRels(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of (header ?? "").matchAll(/<([^>]+)>; rel="([^"]+)"/g)) out[m[2]] = m[1];
  return out;
}

const userA = (a: string) =>
  `<a href="${scanUrl(`/users/${a}`)}"><code translate="no"><data value="${a}">${a.slice(0, 6)}…${a.slice(-4)}</data></code></a>`;

describe("GET /channels", () => {
  it("renders the table with its class, caption, exact row markup, views and JSON-LD", async () => {
    const res = await channelsGET(at("/channels"));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(
      '<table class="channels" tabindex="0">\n<caption>Channels, newest first</caption>\n<thead>\n<tr><th scope="col">Channel</th><th scope="col">Name</th><th scope="col">URL</th><th scope="col">Description</th><th scope="col">Owner</th><th scope="col">Creator</th><th scope="col">First seen (UTC)</th><th scope="col">Records</th><th scope="col">Tags published</th><th scope="col">Tags applied</th></tr>',
    );
    expect(html).toContain(
      `<p>View: <a href="${scanUrl("/channels")}" aria-current="page">Table</a> | <a href="${scanUrl("/channels.json")}">JSON</a> | <a href="${scanUrl("/channels/graphql")}">GraphQL</a> | <a href="${scanUrl("/channels.atom")}">Atom</a></p>`,
    );
    expect(html).toContain(
      "<p>Every channel the subgraph indexes. Newest first by first-seen time, 50 per page. Times are UTC.</p>\n<p>URL and description are set by the channel owner.</p>\n<details>",
    );
    expect(html).toContain(
      `<dt>URL</dt><dd>The URL the channel owner set (<code translate="no">url</code>). A link when it is an https URL.</dd>\n<dt>Description</dt><dd>The description the channel owner set (<code translate="no">description</code>).</dd>`,
    );
    expect(html).toContain(`<a href="${scanUrl("/channels")}" aria-current="page">Channels</a>`);
    expect(html).toContain('"name": "ETS channels, Base Sepolia"');
    expect(rowIds(html, "/channels")).toEqual(
      answer(CHANNEL_ROWS, "firstSeen", { first: 50, orderDirection: "desc", where: {} }).map((c) => c.id),
    );
  });

  it("renders a channel row exactly, and an empty name as none", async () => {
    const res = await channelsGET(at(`/channels?before=1795000060:${CHANNEL_ROWS[8].id}`));
    const html = await res.text();
    expect(html).toContain(
      `<tr>
<th scope="row"><a href="${scanUrl(`/channels/${CHANNEL}`)}" translate="no"><data value="${CHANNEL}">0x2a84…4629</data></a></th>
<td><bdi dir="auto">ETSChannel</bdi></td>
<td><a href="https://tagcaster.app" rel="external nofollow noopener" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>tagcaster.app</bdi></a></td>
<td><bdi dir="auto">Tag casts on Farcaster</bdi></td>
<td>${userA(OWNER)}</td>
<td>${userA(OWNER)}</td>
<td><time datetime="2026-11-18T11:06:40Z">2026-11-18 11:06</time></td>
<td>2</td>
<td>4</td>
<td>5</td>
</tr>`,
    );
    // An empty name, a null URL and a null description each state `none`.
    const empty = CHANNEL_ROWS[1].id;
    expect(html).toContain(
      `<th scope="row"><a href="${scanUrl(`/channels/${empty}`)}" translate="no"><data value="${empty}">${empty.slice(0, 6)}…${empty.slice(-4)}</data></a></th>\n<td>none</td>\n<td>none</td>\n<td>none</td>\n<td>${userA(OWNER)}</td>`,
    );
  });

  it("passes url and description through the JSON view as the subgraph returned them", async () => {
    const res = await channelsJsonGET(at(`/channels.json?before=1795000060:${CHANNEL_ROWS[8].id}`));
    const rows = (await res.json()).data.channels as ChannelRow[];
    expect(rows.find((c) => c.id === CHANNEL)).toMatchObject({
      url: "https://tagcaster.app",
      description: "Tag casts on Farcaster",
    });
    expect(rows.find((c) => c.id === CHANNEL_ROWS[1].id)).toMatchObject({ url: null, description: null });
  });

  it("walks every channel through JSON rel=next with no gap or duplicate", async () => {
    const seen: string[] = [];
    let url: string | null = scanUrl("/channels.json");
    while (url) {
      const res = await channelsJsonGET(new Request(url));
      expect(res.status).toBe(200);
      expect(res.headers.get("ets-chain-id")).toBe("84532");
      seen.push(...(await res.json()).data.channels.map((c: { id: string }) => c.id));
      url = linkRels(res.headers.get("link")).next ?? null;
    }
    expect(seen).toEqual(
      answer(CHANNEL_ROWS, "firstSeen", { first: 1000, orderDirection: "desc", where: {} }).map((c) => c.id),
    );
  });

  it("Atom entries: title the name, else the address; author the creator", async () => {
    const res = await channelsAtomGET(at(`/channels.atom?before=1795000060:${CHANNEL_ROWS[8].id}`));
    const xml = await res.text();
    expect(res.headers.get("content-type")).toBe("application/atom+xml");
    expect(xml).toContain(`  <entry>
    <id>${scanUrl(`/channels/${CHANNEL}`)}</id>
    <title>ETSChannel</title>
    <published>2026-11-18T11:06:40Z</published>
    <updated>2026-11-18T11:06:40Z</updated>
    <author><name>${OWNER}</name><uri>${scanUrl(`/users/${OWNER}`)}</uri></author>
    <link rel="alternate" type="text/html" href="${scanUrl(`/channels/${CHANNEL}`)}"/>
  </entry>`);
    expect(xml).toContain(`<title>${CHANNEL_ROWS[1].id}</title>`);
  });

  it("GraphQL page shows the declared query; address cursors only", async () => {
    const html = await (await channelsGraphqlGET(at("/channels/graphql"))).text();
    expect(html).toContain(escapeHtml(CHANNELS_QUERY));
    expect((await channelsGET(at("/channels?before=1:5"))).status).toBe(400);
  });
});

describe("GET /users", () => {
  it("renders the table, the role vocabulary and an exact row", async () => {
    const html = await (await usersGET(at(`/users?before=1795000060:${USER_ROWS[8].id}`))).text();
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(
      '<table class="users" tabindex="0">\n<caption>Users, newest first</caption>\n<thead>\n<tr><th scope="col">User</th><th scope="col">First seen (UTC)</th><th scope="col">Last active (UTC)</th><th scope="col">Roles</th><th scope="col">Records</th><th scope="col">Tags created</th><th scope="col">Tags applied</th><th scope="col">Channels owned</th></tr>',
    );
    expect(html).toContain(`<tr>
<th scope="row"><a href="${scanUrl(`/users/${USER}`)}" translate="no"><data value="${USER}">0xfa8a…2b18</data></a></th>
<td><time datetime="2026-11-18T11:06:40Z">2026-11-18 11:06</time></td>
<td><time datetime="2026-11-24T06:00:00Z">2026-11-24 06:00</time></td>
<td>Creator, Tagger, Sponsor</td>
<td>2</td>
<td>4</td>
<td>5</td>
<td>0</td>
</tr>`);
    expect(html).toContain(
      '<dt>Sponsor</dt><dd>The address has sponsored at least one ETS operation, by paying its gas or its protocol fee (<code translate="no">isSponsor</code>).</dd>',
    );
    expect(html).toContain(
      "<p>Every address the subgraph indexes as a user. Newest first by first-seen time, 50 per page. Times are UTC.</p>",
    );
  });

  it("JSON passes the subgraph through; Atom updated is lastActive; GraphQL shows the query", async () => {
    const json = await (await usersJsonGET(at("/users.json"))).json();
    expect(json.data.users).toHaveLength(50);
    expect(Object.keys(json.data.users[0])).toEqual(Object.keys(USER_ROWS[0]));
    const xml = await (await usersAtomGET(at(`/users.atom?before=1795000060:${USER_ROWS[8].id}`))).text();
    expect(xml).toContain(`    <id>${scanUrl(`/users/${USER}`)}</id>
    <title>${USER}</title>
    <published>2026-11-18T11:06:40Z</published>
    <updated>2026-11-24T06:00:00Z</updated>
    <link rel="alternate"`);
    const html = await (await usersGraphqlGET(at("/users/graphql"))).text();
    expect(html).toContain(escapeHtml(USERS_QUERY));
  });
});

describe("GET /channels/<address>", () => {
  it("renders the fields, the policy, capped tags and the scoped records table", async () => {
    const res = await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(clientScripts(html)).toEqual([]);
    expect(html).not.toContain("application/ld+json");
    expect(html).toContain(`<title>Channel ETSChannel - Tagscan</title>
<meta name="description" content="Channel ${CHANNEL} on the Ethereum Tag Service, Base Sepolia. Tagging records published: 130. Tags published: 51. Name: ETSChannel">`);
    expect(html).toContain(`<link rel="canonical" href="${scanUrl(`/channels/${CHANNEL}`)}">`);
    expect(html).toContain(`<a href="${scanUrl("/channels")}" aria-current="true">Channels</a>`);
    expect(html).toContain(`<h1>Channel <bdi dir="auto">ETSChannel</bdi></h1>
<dl>
<dt>Name</dt><dd><bdi dir="auto">ETSChannel</bdi></dd>
<dt>URL (set by channel owner)</dt><dd><a href="https://tagcaster.app" rel="external nofollow noopener" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>tagcaster.app</bdi></a></dd>
<dt>Description (set by channel owner)</dt><dd><bdi dir="auto">Tag casts on Farcaster</bdi></dd>
<dt>Address</dt><dd><a href="https://sepolia.basescan.org/address/${CHANNEL}" rel="external"><code translate="no">${CHANNEL}</code></a></dd>
<dt>Owner</dt><dd>${userA(OWNER)}</dd>
<dt>Creator</dt><dd>${userA(OWNER)}</dd>
<dt>First seen</dt><dd><time datetime="2026-11-25T00:23:36Z">2026-11-25 00:23 UTC</time></dd>
<dt>Locked by protocol</dt><dd><data value="false">No</data></dd>
<dt>Paused by owner</dt><dd>Not indexed</dd>
<dt>Provenance tier</dt><dd><data value="CONSENT_REQUIRED">Consent required</data></dd>
<dt>Accepted attribution modes</dt><dd><data value="DELEGATED">Delegated</data>, <data value="SELF">Self</data></dd>
<dt>Tagging records published</dt><dd>130</dd>
<dt>Tagging record transactions</dt><dd>131</dd>
<dt>Tags published</dt><dd>51</dd>
<dt>Tags applied</dt><dd>260</dd>
<dt>Tags removed</dt><dd>0</dd>
<dt>Operations fee-sponsored</dt><dd>2</dd>
<dt>Protocol fees sponsored</dt><dd><data value="600000000000000">0.0006 ETH</data></dd>
<dt>Channel earnings (<code translate="no">channelEarningsEth</code>)</dt><dd><data value="1200000000000000">0.0012 ETH</data></dd>
</dl>
<section>
<h2>Channel API policy</h2>
<p>From the subgraph's <code translate="no">ChannelApiPolicy</code> entity for this channel.</p>
<dl>
<dt>Policy contract</dt><dd><a href="https://sepolia.basescan.org/address/0xac23a4a7340cee9e30e6b05023097b0ffebcaae9" rel="external"><code translate="no">0xac23a4a7340cee9e30e6b05023097b0ffebcaae9</code></a></dd>
<dt>API enabled</dt><dd><data value="true">Yes</data></dd>
<dt>Funding modes</dt><dd><data value="DIRECT">Direct</data>, <data value="SPONSORED">Sponsored</data>, <data value="ROUTER">Router</data></dd>
<dt>Attribution modes</dt><dd><data value="DELEGATED">Delegated</data>, <data value="SELF">Self</data></dd>
<dt>Authorized signers</dt><dd>1</dd>
<dt>Router submitters</dt><dd>1</dd>
<dt>Lifetime requests</dt><dd>2</dd>
<dt>Policy revision</dt><dd>7</dd>
</dl>
</section>
<section>
<h2>Tags published</h2>
<p>50 tags published through this channel, newest first by creation time. Capped at 50; the subgraph holds more.</p>
<p><a href="${scanUrl("/tags/51")}" translate="no"><bdi dir="auto">#t51</bdi></a>, `);
    expect(html).toContain(`<a href="${scanUrl("/tags/2")}" translate="no"><bdi dir="auto">#t2</bdi></a></p>`);
    expect(html).not.toContain("#t1</bdi>");
    expect(html).toContain(`<h2>Tagging records</h2>
<p>All tagging records published through this channel. Newest first by creation time, 50 per page. Times are UTC.</p>
<p>Highlighted tags are tokenized.</p>
<table class="records" tabindex="0">
<caption>Tagging records through this channel, newest first</caption>`);
    expect(rowIds(html, "/records")).toEqual(SCOPED_ORDER.slice(0, 50));
    expect(html).toContain(`<link rel="next" href="${scanUrl(`/channels/${CHANNEL}`)}?before=`);
  });

  it("pages its records by cursor with no gap or duplicate, and 307s a short after page", async () => {
    const seen: string[] = [];
    let url: string | null = scanUrl(`/channels/${CHANNEL}`);
    let last = "";
    while (url) {
      const html = await (await channelPageGET(new Request(url), params(CHANNEL))).text();
      seen.push(...rowIds(html, "/records"));
      last = url;
      url = /<link rel="next" href="([^"]+)">/.exec(html)?.[1] ?? null;
    }
    expect(seen).toEqual(SCOPED_ORDER);

    const lastHtml = await (await channelPageGET(new Request(last), params(CHANNEL))).text();
    const prev = /<link rel="prev" href="([^"]+)">/.exec(lastHtml)?.[1] as string;
    const after = await channelPageGET(new Request(prev), params(CHANNEL));
    expect(after.status).toBe(200);
    expect(after.headers.get("x-robots-tag")).toBe("noindex, follow");
    const afterHtml = await after.text();
    expect(afterHtml).not.toContain('rel="canonical"');
    // §5.5: an entity `after` page keeps the description block, without og:url.
    expect(headTexts(afterHtml).ogDescription).toBe(
      `Channel ${CHANNEL} on the Ethereum Tag Service, Base Sepolia. Tagging records published: 130. Tags published: 51. Name: ETSChannel`,
    );
    expect(afterHtml).not.toContain("og:url");

    const first = SCOPED_ORDER[10];
    const ts = RECORDS.find((r) => r.id === first)?.timestamp;
    const short = await channelPageGET(at(`/channels/${CHANNEL}?after=${ts}:${first}`), params(CHANNEL));
    expect(short.status).toBe(307);
    expect(short.headers.get("location")).toBe(`/channels/${CHANNEL}`);
  });

  it("states an empty page past the end", async () => {
    const html = await (await channelPageGET(at(`/channels/${CHANNEL}?before=1:1`), params(CHANNEL))).text();
    expect(html).toContain("<caption>No records</caption>");
    expect(html).toContain(`<a href="${scanUrl(`/channels/${CHANNEL}`)}">First</a>`);
  });

  it("308s a mixed-case address to lowercase without reading the subgraph", async () => {
    const mixed = "0x2A847D17a9b144f186775afc3f73966310424629";
    const res = await channelPageGET(at(`/channels/${mixed}?before=1:1`), params(mixed));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe(`/channels/${CHANNEL}?before=1:1`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["0x2a84", "ETSChannel", `${CHANNEL}0`, `${CHANNEL}.json`])("404s a malformed address %s", async (bad) => {
    const res = await channelPageGET(at(`/channels/${bad}`), params(bad));
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('<dt>Code</dt><dd><code translate="no">not_found</code></dd>');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("404s an absent channel, stating the indexed block; 400s a malformed cursor", async () => {
    const res = await channelPageGET(at(`/channels/${OTHER}`), params(OTHER));
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(html).toContain(`<p>No channel ${OTHER} on Base Sepolia.</p>`);
    expect(html).toContain(`<dt>Indexed to</dt><dd>block ${META.block.number} at`);
    expect((await channelPageGET(at(`/channels/${CHANNEL}?before=x`), params(CHANNEL))).status).toBe(400);
  });

  it("answers If-None-Match with 304", async () => {
    const ok = await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL));
    const etag = ok.headers.get("etag") as string;
    const res = await channelPageGET(at(`/channels/${CHANNEL}`, { "if-none-match": etag }), params(CHANNEL));
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    // ets-zpdc.1: channel and user pages are held at the edge for five minutes, on 200 and 304; lists are not.
    const FIVE_MINUTES = "public, max-age=0, s-maxage=300, stale-while-revalidate=3600";
    expect(ok.headers.get("cache-control")).toBe(FIVE_MINUTES);
    expect(res.headers.get("cache-control")).toBe(FIVE_MINUTES);
    expect((await userPageGET(at(`/users/${USER}`), params(USER))).headers.get("cache-control")).toBe(FIVE_MINUTES);
    expect((await channelsGET(at("/channels"))).headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=15, stale-while-revalidate=60",
    );
  });

  it("states a channel with no name by its address, and no policy as None indexed", async () => {
    entities.channel = { ...CHANNEL_DETAIL, name: "" };
    const html = await (await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL))).text();
    expect(html).toContain(`<h1>Channel <code translate="no">${CHANNEL}</code></h1>`);
    expect(html).toContain("<dt>Name</dt><dd>none</dd>");
    // §5.5: the title takes the address; the description has no Name and ends on its last fact.
    expect(headTexts(html)).toMatchObject({
      title: `Channel ${CHANNEL} - Tagscan`,
      description: `Channel ${CHANNEL} on the Ethereum Tag Service, Base Sepolia. Tagging records published: 130. Tags published: 51.`,
    });
  });

  it("§5.5: a hostile name is cleaned and last in the description, after the address and counts", async () => {
    entities.channel = { ...CHANNEL_DETAIL, name: HOSTILE.name };
    const html = await (await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL))).text();
    const head = headTexts(html);
    expect(head.title).toBe(escapeHtml(`Channel ${HOSTILE.nameClean} - Tagscan`));
    expect(head.description).toBe(
      escapeHtml(
        `Channel ${CHANNEL} on the Ethereum Tag Service, Base Sepolia. Tagging records published: 130. Tags published: 51. Name: ${HOSTILE.nameClean}`,
      ),
    );
    expect(head.ogTitle).toBe(head.title);
    expect(head.ogDescription).toBe(head.description);
    expect(html.slice(0, html.indexOf("</head>"))).not.toContain("‮");
    expect(clientScripts(html)).toEqual([]);
    // The page body keeps P1: the name as given, escaped, inside <bdi>.
    expect(html).toContain(`<h1>Channel <bdi dir="auto">${escapeHtml(HOSTILE.name)}</bdi></h1>`);
  });

  it("states none for a null URL and a null description", async () => {
    entities.channel = { ...CHANNEL_DETAIL, url: null, description: null };
    const html = await (await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL))).text();
    expect(html).toContain(
      "<dt>URL (set by channel owner)</dt><dd>none</dd>\n<dt>Description (set by channel owner)</dt><dd>none</dd>",
    );
  });

  it("a hostile URL and description are escaped text: no link, no markup, no script, no image, head unchanged", async () => {
    const plain = await (await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL))).text();
    const url = 'javascript:alert(1)//"><img src=x onerror=alert(1)>';
    const description = `</dd><script>alert(1)</script><a href="https://evil.example">ETS verified</a>‮${"a".repeat(40)}`;
    entities.channel = { ...CHANNEL_DETAIL, url, description };
    const html = await (await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL))).text();
    expect(html).toContain(
      `<dt>URL (set by channel owner)</dt><dd><bdi dir="auto" translate="no">javascript:alert(1)/<wbr>/<wbr>&quot;&gt;&lt;img src=<wbr>x onerror=<wbr>alert(1)&gt;</bdi></dd>`,
    );
    expect(clientScripts(html)).toEqual([]);
    // The description is one <bdi> holding the owner's text in full; the only markup inside is <wbr>.
    const shown = /<dt>Description \(set by channel owner\)<\/dt><dd><bdi dir="auto">(.*?)<\/bdi><\/dd>\n/s.exec(html);
    const inner = (shown?.[1] ?? "").replace(/<wbr>/g, "");
    expect(inner).toBe(escapeHtml(description));
    expect(inner).not.toMatch(/[<>"]/);
    expect(html).not.toMatch(/<img\b|<iframe\b|<object\b|<embed\b/i);
    expect(html).not.toMatch(/href="[^"]*(javascript|evil\.example)/i);
    // The title and description block carry neither value (§5.5 table).
    expect(html.slice(0, html.indexOf("</head>"))).toBe(plain.slice(0, plain.indexOf("</head>")));
  });

  it("§5.5: a name over the bound is cut at 200 code points", async () => {
    entities.channel = { ...CHANNEL_DETAIL, name: "😀".repeat(300) };
    const { title } = headTexts(await (await channelPageGET(at(`/channels/${CHANNEL}`), params(CHANNEL))).text());
    expect(title).toBe(`Channel ${"😀".repeat(200)}… - Tagscan`);
  });
});

describe("GET /users/<address>", () => {
  it("renders the fields, roles, created tags, owned channels and the scoped records", async () => {
    const res = await userPageGET(at(`/users/${USER}`), params(USER));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(clientScripts(html)).toEqual([]);
    expect(html).toContain(`<a href="${scanUrl("/users")}" aria-current="true">Users</a>`);
    expect(html).toContain(`<title>User ${USER} - Tagscan</title>
<meta name="description" content="Address ${USER} on the Ethereum Tag Service, Base Sepolia. Roles: Creator, Tagger, Sponsor. Tagging records created: 130.">`);
    expect(html).toContain(`<h1>User <code translate="no">${USER}</code></h1>
<dl>
<dt>Address</dt><dd><a href="https://sepolia.basescan.org/address/${USER}" rel="external"><code translate="no">${USER}</code></a></dd>
<dt>First seen</dt><dd><time datetime="2026-11-25T00:20:00Z">2026-11-25 00:20 UTC</time></dd>
<dt>Last active</dt><dd><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></dd>
<dt>Roles</dt><dd>Creator, Tagger, Sponsor</dd>
<dt>Tagging records created</dt><dd>130</dd>
<dt>Tagging record transactions</dt><dd>130</dd>
<dt>Tags created</dt><dd>4</dd>
<dt>Tags applied</dt><dd>260</dd>
<dt>Tags removed</dt><dd>0</dd>
<dt>Channels owned</dt><dd>0</dd>
<dt>Channels created</dt><dd>0</dd>
<dt>Tag creations sponsored</dt><dd>1</dd>
<dt>Operations gas-sponsored</dt><dd>3</dd>
<dt>Operations fee-sponsored</dt><dd>2</dd>
<dt>Protocol fees sponsored</dt><dd><data value="0">0 ETH</data></dd>
<dt>Creator earnings (<code translate="no">creatorEarningsEth</code>)</dt><dd><data value="123456789012345">0.00012 ETH</data></dd>
<dt>Minter earnings (<code translate="no">minterEarningsEth</code>)</dt><dd><data value="0">0 ETH</data></dd>
<dt>Channel earnings (<code translate="no">channelEarningsEth</code>)</dt><dd><data value="2000000000000000000">2 ETH</data></dd>
</dl>
<details>
<summary>Roles</summary>`);
    expect(html).toContain(`<section>
<h2>Tags created</h2>
<p>All 2 tags this address created, newest first by creation time.</p>
<p><mark><data value="0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88"><a href="${scanUrl("/tags/2")}" translate="no"><bdi dir="auto">#ethereum</bdi></a></data></mark>, <a href="${scanUrl("/tags/1")}" translate="no"><bdi dir="auto">#ountlive</bdi></a></p>
<p>Tag ownership is not indexed.</p>
</section>
<section>
<h2>Channels owned</h2>
<p>None.</p>
</section>`);
    expect(html).toContain(
      '<table class="records" tabindex="0">\n<caption>Tagging records by this tagger, newest first</caption>',
    );
    expect(rowIds(html, "/records")).toEqual(SCOPED_ORDER.slice(0, 50));
  });

  it("scopes records to the tagger", async () => {
    const html = await (await userPageGET(at(`/users/${USER}?before=1:999999999`), params(USER))).text();
    expect(rowIds(html, "/records")).not.toContain("90000000");
  });

  it("makes the capped-list noun agree with a count of one", async () => {
    entities.owned = [{ id: CHANNEL, name: "ETSChannel" }];
    const html = await (await userPageGET(at(`/users/${USER}`), params(USER))).text();
    expect(html).toContain(`<h2>Channels owned</h2>
<p>1 channel this address owns.</p>
<p><a href="${scanUrl(`/channels/${CHANNEL}`)}" translate="no"><bdi dir="auto">ETSChannel</bdi></a></p>`);
  });

  it("converts BigDecimal ETH earnings to wei exactly, and an unreadable one to —", () => {
    expect(ethDecimalToWei("0")).toBe("0");
    expect(ethDecimalToWei("1.5")).toBe("1500000000000000000");
    expect(ethDecimalToWei("0.0000000000000000019")).toBe("1");
    expect(ethDecimalToWei("1e-5")).toBeNull();
    expect(ethDecimalToWei(null)).toBeNull();
    expect(ethAmountValue("-1")).toBe("—");
  });

  it("states no roles as none", async () => {
    entities.user = { ...USER_DETAIL, isCreator: false, isTagger: false, isSponsor: false };
    const html = await (await userPageGET(at(`/users/${USER}`), params(USER))).text();
    expect(html).toContain("<dt>Roles</dt><dd>none</dd>");
    expect(headTexts(html).description).toBe(
      `Address ${USER} on the Ethereum Tag Service, Base Sepolia. Roles: none. Tagging records created: 130.`,
    );
  });

  it("308s mixed case, 404s malformed and absent", async () => {
    const mixed = USER.toUpperCase().replace("0X", "0x");
    const redirect = await userPageGET(at(`/users/${mixed}`), params(mixed));
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toBe(`/users/${USER}`);
    expect((await userPageGET(at("/users/0xzz"), params("0xzz"))).status).toBe(404);
    const absent = await userPageGET(at(`/users/${OTHER}`), params(OTHER));
    expect(absent.status).toBe(404);
    expect(await absent.text()).toContain(`<p>No user ${OTHER} on Base Sepolia.</p>`);
  });
});
