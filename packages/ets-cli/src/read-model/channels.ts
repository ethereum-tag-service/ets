import type { SubgraphClient } from "./client.js";

export interface ChannelSummary {
  address: string;
  name: string;
  owner: string;
  firstSeen: string;
  tagsPublished: number;
  taggingRecordsPublished: number;
  pausedByOwner: boolean;
  lockedByProtocol: boolean;
}

interface ChannelsQueryResult {
  channels: Array<{
    id: string;
    name: string;
    owner: string;
    firstSeen: string;
    tagsPublished: number;
    taggingRecordsPublished: number;
    pausedByOwner: boolean;
    lockedByProtocol: boolean;
  }>;
}

const CHANNELS_QUERY = `
  query Channels($first: Int!, $skip: Int!, $orderBy: Channel_orderBy!, $orderDirection: OrderDirection!) {
    channels(first: $first, skip: $skip, orderBy: $orderBy, orderDirection: $orderDirection) {
      id
      name
      owner
      firstSeen
      tagsPublished
      taggingRecordsPublished
      pausedByOwner
      lockedByProtocol
    }
  }
`;

export async function fetchChannels(
  client: SubgraphClient,
  options: { first?: number; skip?: number; orderBy?: string; orderDirection?: string } = {},
): Promise<ChannelSummary[]> {
  const { first = 100, skip = 0, orderBy = "firstSeen", orderDirection = "desc" } = options;

  const data = await client.query<ChannelsQueryResult>(CHANNELS_QUERY, {
    first,
    skip,
    orderBy,
    orderDirection,
  });

  return data.channels.map((ch) => ({
    address: ch.id,
    name: ch.name,
    owner: ch.owner,
    firstSeen: ch.firstSeen,
    tagsPublished: ch.tagsPublished,
    taggingRecordsPublished: ch.taggingRecordsPublished,
    pausedByOwner: ch.pausedByOwner,
    lockedByProtocol: ch.lockedByProtocol,
  }));
}

const CHANNEL_BY_ADDRESS_QUERY = `
  query Channel($id: ID!) {
    channel(id: $id) {
      id
      name
      owner
      firstSeen
      tagsPublished
      taggingRecordsPublished
      pausedByOwner
      lockedByProtocol
    }
  }
`;

interface ChannelByAddressResult {
  channel: {
    id: string;
    name: string;
    owner: string;
    firstSeen: string;
    tagsPublished: number;
    taggingRecordsPublished: number;
    pausedByOwner: boolean;
    lockedByProtocol: boolean;
  } | null;
}

export async function fetchChannelByAddress(client: SubgraphClient, address: string): Promise<ChannelSummary | null> {
  const data = await client.query<ChannelByAddressResult>(CHANNEL_BY_ADDRESS_QUERY, {
    id: address.toLowerCase(),
  });

  if (!data.channel) return null;

  const ch = data.channel;
  return {
    address: ch.id,
    name: ch.name,
    owner: ch.owner,
    firstSeen: ch.firstSeen,
    tagsPublished: ch.tagsPublished,
    taggingRecordsPublished: ch.taggingRecordsPublished,
    pausedByOwner: ch.pausedByOwner,
    lockedByProtocol: ch.lockedByProtocol,
  };
}
