import { Address } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { handleTokenCreated } from "../../src/mappings/ClankerFactory";
import { handleTagCreated } from "../../src/mappings/ETSToken";
import { handleTransfer } from "../../src/mappings/TagCoin";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
} from "../shared/contract-mocks";
import { mockTokenCreatedEvent } from "../shared/events/clanker";
import { mockTagCreatedEvent } from "../shared/events/ets-token";
import { mockTagCoinTransferEvent } from "../shared/events/tag-coin";
import {
  CHANNEL_ADDRESS,
  DEFAULT_TAG_DISPLAY,
  DEFAULT_TAG_ID,
  DEFAULT_TAG_INPUT,
  DEFAULT_TAG_MACHINE_NAME,
  TAG_COIN_ADDRESS,
} from "../shared/fixtures";

function setupChannelMocks(): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked();
  mockETSChannelOwner();
  mockETSChannelCreator();
  mockETSChannelPaused();
}

test("tag creation and clanker enrichment share fixtures", () => {
  clearStore();

  setupChannelMocks();

  const tagCreated = mockTagCreatedEvent();
  handleTagCreated(tagCreated);

  const tokenCreated = mockTokenCreatedEvent();
  handleTokenCreated(tokenCreated);

  const transfer = mockTagCoinTransferEvent(Address.zero(), CHANNEL_ADDRESS);
  handleTransfer(transfer);

  const tagId = DEFAULT_TAG_ID.toString();
  const coinAddress = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "originalInput", DEFAULT_TAG_INPUT);
  assert.fieldEquals("Tag", tagId, "displayVersion", DEFAULT_TAG_DISPLAY);
  assert.fieldEquals("Tag", tagId, "machineName", DEFAULT_TAG_MACHINE_NAME);
  assert.fieldEquals("Tag", tagId, "channel", CHANNEL_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "coinAddress", coinAddress);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");

  assert.fieldEquals("TagCoinMetrics", TAG_COIN_ADDRESS.toHexString(), "totalSupply", "1");

  clearStore();
});
