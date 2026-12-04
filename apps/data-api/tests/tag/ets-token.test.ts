import { Address, BigInt as GraphBigInt, store } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensureTag } from "../../src/entities/Tag";
import {
  handleAccessControlsSet,
  handleETSCoreSet,
  handleInitialized,
  handleTagCoinDeployed,
  handleTagCoinMinted,
  handleTagCreated,
  handleTagMaxStringLengthSet,
  handleTagMinStringLengthSet,
  handleUpgraded,
} from "../../src/mappings/ETSToken";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
  mockETSTaggingFee,
  mockETSTokenGetTagById,
  mockETSTokenMaxLength,
  mockETSTokenMinLength,
} from "../shared/contract-mocks";
import { withoutReceipt } from "../shared/event-base";
import {
  mockETSCoreSetEvent,
  mockETSTokenAccessControlsSetEvent,
  mockETSTokenInitializedEvent,
  mockETSTokenUpgradedEvent,
  mockTagCoinDeployedEvent,
  mockTagCoinMintedEvent,
  mockTagCreatedEvent,
  mockTagMaxStringLengthSetEvent,
  mockTagMinStringLengthSetEvent,
} from "../shared/events/ets-token";
import {
  CHANNEL_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_BLOCK_TIMESTAMP,
  DEFAULT_GAS_PRICE,
  DEFAULT_GAS_USED,
  DEFAULT_TAG_DISPLAY,
  DEFAULT_TAG_ID,
  DEFAULT_TAG_INPUT,
  DEFAULT_TAG_MACHINE_NAME,
  DEFAULT_TAG_MAX_LENGTH,
  DEFAULT_TAG_MIN_LENGTH,
  ETS_TOKEN_ADDRESS,
  RELAYER_ADDRESS,
  TAG_COIN_MINT_TX_HASH,
  TAG_COIN_ADDRESS,
} from "../shared/fixtures";

function setupChannelMocks(): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked();
  mockETSChannelOwner();
  mockETSChannelCreator();
  mockETSChannelPaused();
}

function setupGlobalSettingsMocks(): void {
  mockETSTaggingFee();
  mockETSTokenMinLength();
  mockETSTokenMaxLength();
}

test("handleInitialized and tag length settings update release/global settings", () => {
  clearStore();

  handleInitialized(mockETSTokenInitializedEvent(7));
  setupGlobalSettingsMocks();

  assert.fieldEquals("Release", "ETSRelease", "etsToken", ETS_TOKEN_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsTokenVersion", "7");
  assert.fieldEquals("Release", "ETSRelease", "etsTokenVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());

  handleTagMinStringLengthSet(mockTagMinStringLengthSetEvent(DEFAULT_TAG_MIN_LENGTH));
  handleTagMaxStringLengthSet(mockTagMaxStringLengthSetEvent(DEFAULT_TAG_MAX_LENGTH));

  assert.fieldEquals("GlobalSettings", "globalSettings", "tagMinStringLength", DEFAULT_TAG_MIN_LENGTH.toString());
  assert.fieldEquals("GlobalSettings", "globalSettings", "tagMaxStringLength", DEFAULT_TAG_MAX_LENGTH.toString());

  clearStore();
});

test("handleTagCreated attributes creator, channel, sponsor, and gas costs", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const expectedGas = DEFAULT_GAS_USED.times(DEFAULT_GAS_PRICE);

  assert.fieldEquals("Tag", tagId, "originalInput", DEFAULT_TAG_INPUT);
  assert.fieldEquals("Tag", tagId, "displayVersion", DEFAULT_TAG_DISPLAY);
  assert.fieldEquals("Tag", tagId, "machineName", DEFAULT_TAG_MACHINE_NAME);
  assert.fieldEquals("Tag", tagId, "creator", CREATOR_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "channel", CHANNEL_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "creationGasPaidBy", CREATOR_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "creationGasUsed", DEFAULT_GAS_USED.toString());
  assert.fieldEquals("Tag", tagId, "creationGasPrice", DEFAULT_GAS_PRICE.toString());
  assert.fieldEquals("Tag", tagId, "creationGasCostWei", expectedGas.toString());

  assert.fieldEquals("Creator", CREATOR_ADDRESS.toHexString(), "tagsCreated", "1");
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "tagsPublished", "1");

  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "tagsCreated", "1");
  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "isCreator", "true");
  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "tagCreationsSponsored", "1");
  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "isSponsor", "true");

  assert.fieldEquals("Platform", "ETSPlatform", "sponsorCount", "1");
  assert.fieldEquals("Platform", "ETSPlatform", "totalTagCreationGasCostWei", expectedGas.toString());
  assert.fieldEquals("Platform", "ETSPlatform", "totalGasCostWei", expectedGas.toString());

  clearStore();
});

test("relay tag creation uses transaction sender for sponsorship", () => {
  clearStore();
  setupChannelMocks();

  const relayEvent = mockTagCreatedEvent();
  relayEvent.transaction.from = RELAYER_ADDRESS;

  handleTagCreated(relayEvent);

  const tagId = DEFAULT_TAG_ID.toString();
  assert.fieldEquals("Tag", tagId, "creator", CREATOR_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "creationGasPaidBy", RELAYER_ADDRESS.toHexString());

  assert.fieldEquals("User", RELAYER_ADDRESS.toHexString(), "tagCreationsSponsored", "1");
  assert.fieldEquals("User", RELAYER_ADDRESS.toHexString(), "isSponsor", "true");
  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "tagsCreated", "1");

  clearStore();
});

test("missing receipts keep sponsor attribution and avoid corrupting gas fields", () => {
  clearStore();
  setupChannelMocks();

  const noReceiptEvent = withoutReceipt(mockTagCreatedEvent());
  handleTagCreated(noReceiptEvent);

  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "tagCreationsSponsored", "1");
  assert.fieldEquals("Platform", "ETSPlatform", "totalTagCreationGasCostWei", "0");
  assert.fieldEquals("Platform", "ETSPlatform", "totalGasCostWei", "0");

  const tag = store.get("Tag", DEFAULT_TAG_ID.toString());
  if (tag === null || tag.get("creationGasCostWei") !== null) {
    throw new Error("Expected Tag.creationGasCostWei to remain unset when receipt is missing");
  }

  clearStore();
});

test("handleTagCoinDeployed sets lookup and remains safe on duplicates/missing tags", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  handleTagCoinDeployed(mockTagCoinDeployedEvent());
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);

  const missingTagId = GraphBigInt.fromI32(9999);
  const missingCoin = Address.fromString("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  handleTagCoinDeployed(mockTagCoinDeployedEvent(2, missingTagId, missingCoin));

  assert.notInStore("TagByCoinAddress", missingCoin.toHexString().toLowerCase());

  clearStore();
});

test("handleTagCoinMinted sets minter/mintChannel and tokenizes tag", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinMinted(mockTagCoinMintedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Tag", tagId, "mintTxHash", TAG_COIN_MINT_TX_HASH.toHexString());
  assert.fieldEquals("Tag", tagId, "minter", RELAYER_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "mintChannel", CHANNEL_ADDRESS.toHexString());
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("handleTagCoinMinted counts the mint once when ensureTag first creates the tag with a coin", () => {
  clearStore();
  setupChannelMocks();
  // No TagCreated: getTagById at the mint block already returns the coin.
  mockETSTokenGetTagById();

  handleTagCoinMinted(mockTagCoinMintedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Tag", tagId, "mintTxHash", TAG_COIN_MINT_TX_HASH.toHexString());
  assert.fieldEquals("Tag", tagId, "minter", RELAYER_ADDRESS.toHexString());
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  // Re-delivery and a second tokenizing event for the same tag do not recount.
  handleTagCoinMinted(mockTagCoinMintedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("ensureTag that creates a tokenized tag counts it once", () => {
  clearStore();
  setupChannelMocks();
  mockETSTokenGetTagById();

  const tagId = DEFAULT_TAG_ID.toString();
  ensureTag(tagId, mockTagCreatedEvent());

  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  // A second ensure loads the stored tag; a later mint event finds it tokenized.
  ensureTag(tagId, mockTagCreatedEvent());
  handleTagCoinMinted(mockTagCoinMintedEvent());
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("no-op handlers stay non mutating", () => {
  clearStore();

  handleETSCoreSet(mockETSCoreSetEvent());
  handleAccessControlsSet(mockETSTokenAccessControlsSetEvent());
  handleUpgraded(mockETSTokenUpgradedEvent());

  assert.notInStore("Release", "ETSRelease");
  assert.notInStore("GlobalSettings", "globalSettings");

  clearStore();
});
