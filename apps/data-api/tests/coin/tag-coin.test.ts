import { Address, BigDecimal } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensureTagCoinMetrics } from "../../src/entities/TagCoinMetrics";
import { handleTagCoinDeployed, handleTagCreated } from "../../src/mappings/ETSToken";
import { handleTransfer, handleUpdateImage } from "../../src/mappings/TagCoin";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
} from "../shared/contract-mocks";
import { mockTagCoinDeployedEvent, mockTagCreatedEvent } from "../shared/events/ets-token";
import { mockTagCoinTransferEvent, mockTagCoinUpdateImageEvent } from "../shared/events/tag-coin";
import { CHANNEL_ADDRESS, DEFAULT_TAG_ID, RELAYER_ADDRESS, TAGGER_ADDRESS, TAG_COIN_ADDRESS } from "../shared/fixtures";

function setupChannelMocks(): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked();
  mockETSChannelOwner();
  mockETSChannelCreator();
  mockETSChannelPaused();
}

function setupTagWithCoin(): void {
  setupChannelMocks();
  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());
}

// Test 1: transfers update supply, holder count, and market cap

test("handleTransfer updates supply, holder count, and market cap across mint/transfer/burn", () => {
  clearStore();
  setupTagWithCoin();

  const mintEvent = mockTagCoinTransferEvent(Address.zero(), TAGGER_ADDRESS);
  const metrics = ensureTagCoinMetrics(TAG_COIN_ADDRESS, mintEvent);
  metrics.currentPriceEth = BigDecimal.fromString("2");
  metrics.save();

  handleTransfer(mintEvent);

  const coinId = TAG_COIN_ADDRESS.toHexString();
  const holderId = `${TAG_COIN_ADDRESS.toHexString()}-${TAGGER_ADDRESS.toHexString()}`;

  assert.fieldEquals("TagCoinMetrics", coinId, "totalSupply", "1");
  assert.fieldEquals("TagCoinMetrics", coinId, "holderCount", "1");
  assert.fieldEquals("TagCoinMetrics", coinId, "marketCapEth", "2");
  assert.fieldEquals("TagCoinHolder", holderId, "balance", "1");

  const transferEvent = mockTagCoinTransferEvent(TAGGER_ADDRESS, RELAYER_ADDRESS);
  handleTransfer(transferEvent);

  const relayerHolderId = `${TAG_COIN_ADDRESS.toHexString()}-${RELAYER_ADDRESS.toHexString()}`;
  assert.fieldEquals("TagCoinMetrics", coinId, "holderCount", "1");
  assert.fieldEquals("TagCoinHolder", holderId, "balance", "0");
  assert.fieldEquals("TagCoinHolder", relayerHolderId, "balance", "1");

  const burnEvent = mockTagCoinTransferEvent(RELAYER_ADDRESS, Address.zero());
  handleTransfer(burnEvent);

  assert.fieldEquals("TagCoinMetrics", coinId, "totalSupply", "0");
  assert.fieldEquals("TagCoinMetrics", coinId, "holderCount", "0");
  assert.fieldEquals("TagCoinMetrics", coinId, "marketCapEth", "0");

  clearStore();
});

// Test 2: UpdateImage updates tag image

test("handleUpdateImage updates tag imageUri", () => {
  clearStore();
  setupTagWithCoin();

  const image = "ipfs://tag-image";
  handleUpdateImage(mockTagCoinUpdateImageEvent(image));

  assert.fieldEquals("Tag", DEFAULT_TAG_ID.toString(), "imageUri", image);

  clearStore();
});

// Test 3: UpdateImage stays safe on missing tag lookup

test("handleUpdateImage remains safe when tag lookup is missing", () => {
  clearStore();

  handleUpdateImage(mockTagCoinUpdateImageEvent("ipfs://missing"));

  assert.notInStore("Tag", DEFAULT_TAG_ID.toString());
  assert.notInStore("TagByCoinAddress", TAG_COIN_ADDRESS.toHexString().toLowerCase());
  assert.notInStore("Channel", CHANNEL_ADDRESS.toHexString());

  clearStore();
});
