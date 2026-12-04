import { BigDecimal, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { ensureUser } from "../../src/entities/User";
import { Channel, GlobalSettings } from "../../src/generated/schema";
import { buildBaseEvent, buildReceipt } from "./event-base";
import {
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_CHANNEL_NAME,
  DEFAULT_TAGGING_FEE,
} from "./fixtures";

export { buildBaseEvent, buildReceipt };

export function setupGlobalSettings(taggingFee: GraphBigInt = DEFAULT_TAGGING_FEE): GlobalSettings {
  let settings = GlobalSettings.load("globalSettings");

  if (settings === null) {
    settings = new GlobalSettings("globalSettings");
  }

  settings.tagMinStringLength = GraphBigInt.fromI32(2);
  settings.tagMaxStringLength = GraphBigInt.fromI32(32);
  settings.taggingFee = taggingFee;
  settings.targetDataFee = GraphBigInt.zero();
  settings.save();

  return settings as GlobalSettings;
}

export function setupChannel(event: ethereum.Event, channelName: string = DEFAULT_CHANNEL_NAME): Channel {
  const owner = ensureUser(CHANNEL_OWNER_ADDRESS, event);
  const creator = ensureUser(CREATOR_ADDRESS, event);

  let channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  if (channel === null) {
    channel = new Channel(CHANNEL_ADDRESS.toHexString());
  }

  channel.name = channelName;
  channel.lockedByProtocol = false;
  channel.pausedByOwner = false;
  channel.owner = CHANNEL_OWNER_ADDRESS.toHexString();
  channel.ownerUser = owner.id;
  channel.creator = CREATOR_ADDRESS.toHexString();
  channel.creatorUser = creator.id;
  channel.firstSeen = event.block.timestamp;
  channel.tagsPublished = GraphBigInt.fromI32(0);
  channel.tagsApplied = GraphBigInt.fromI32(0);
  channel.tagsRemoved = GraphBigInt.fromI32(0);
  channel.taggingRecordsPublished = GraphBigInt.fromI32(0);
  channel.taggingRecordTxns = GraphBigInt.fromI32(0);
  channel.publishedTagsAddedToTaggingRecords = GraphBigInt.fromI32(0);
  channel.publishedTagsRemovedFromTaggingRecords = GraphBigInt.fromI32(0);
  channel.publishedTagsTaggingFeeRevenue = GraphBigInt.fromI32(0);
  channel.taggingRecordsFeeSponsored = GraphBigInt.fromI32(0);
  channel.totalTaggingFeesSponsoredWei = GraphBigInt.fromI32(0);
  channel.totalTargetDataFeesSponsoredWei = GraphBigInt.fromI32(0);
  channel.totalProtocolFeesSponsoredWei = GraphBigInt.fromI32(0);
  channel.channelEarningsEth = BigDecimal.zero();
  channel.acceptedAttributionModes = [];
  channel.provenanceTier = "SELF_ONLY";
  channel.save();

  return channel as Channel;
}
