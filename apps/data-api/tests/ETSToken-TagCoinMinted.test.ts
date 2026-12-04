import { Address, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensureTag } from "../src/entities/Tag";
import { handleTokenCreated } from "../src/mappings/ClankerFactory";
import { handleTagCoinDeployed, handleTagCoinMinted, handleTagCreated } from "../src/mappings/ETSToken";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
  mockETSTokenGetTagById,
} from "./shared/contract-mocks";
import { mockTokenCreatedEvent } from "./shared/events/clanker";
import { mockTagCoinDeployedEvent, mockTagCoinMintedEvent, mockTagCreatedEvent } from "./shared/events/ets-token";
import {
  CHANNEL_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_BLOCK_TIMESTAMP,
  DEFAULT_POOL_ID,
  DEFAULT_TAG_CREATED_AT,
  DEFAULT_TAG_DISPLAY,
  DEFAULT_TAG_ID,
  DEFAULT_TAG_INPUT,
  DEFAULT_TAG_MACHINE_NAME,
  DEFAULT_TOKEN_METADATA,
  RELAYER_ADDRESS,
  TAG_COIN_ADDRESS,
  TAG_COIN_DEPLOY_TX_HASH,
  TAG_COIN_MINT_TX_HASH,
} from "./shared/fixtures";

function setupChannelMocks(): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked();
  mockETSChannelOwner();
  mockETSChannelCreator();
  mockETSChannelPaused();
}

test("handleTagCoinMinted populates tokenized fields and lookup", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinMinted(mockTagCoinMintedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Tag", tagId, "mintedAt", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals("Tag", tagId, "mintTxHash", TAG_COIN_MINT_TX_HASH.toHexString());
  assert.fieldEquals("Tag", tagId, "minter", RELAYER_ADDRESS.toHexString());
  assert.fieldEquals("Tag", tagId, "mintChannel", CHANNEL_ADDRESS.toHexString());
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("handleTagCoinMinted remains idempotent on replay", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinMinted(mockTagCoinMintedEvent());
  handleTagCoinMinted(mockTagCoinMintedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("handleTagCoinDeployed canonicalizes to TOKENIZED and stays idempotent", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());
  handleTagCoinDeployed(mockTagCoinDeployedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Tag", tagId, "mintedAt", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals("Tag", tagId, "mintTxHash", TAG_COIN_DEPLOY_TX_HASH.toHexString());
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("TokenCreated before TagCoinMinted preserves canonical status and lookup", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  const tokenCreatedEvent = mockTokenCreatedEvent();
  tokenCreatedEvent.block.timestamp = GraphBigInt.fromI32(1717171600);
  handleTokenCreated(tokenCreatedEvent);

  handleTagCoinMinted(mockTagCoinMintedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Tag", tagId, "mintedAt", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});

test("handleTagCreated writes REGISTERED with no coin", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  assert.fieldEquals("Tag", tagId, "status", "REGISTERED");
  assert.fieldEquals("Tag", tagId, "coinAddress", "null");
  assert.fieldEquals("Tag", tagId, "mintedAt", "0");

  clearStore();
});

test("ensureTag from contract data with no coin writes REGISTERED", () => {
  clearStore();
  mockETSTokenGetTagById(
    DEFAULT_TAG_ID,
    DEFAULT_TAG_INPUT,
    DEFAULT_TAG_DISPLAY,
    DEFAULT_TAG_MACHINE_NAME,
    Address.zero(),
  );

  const tagId = DEFAULT_TAG_ID.toString();
  ensureTag(tagId, mockTagCreatedEvent());

  assert.fieldEquals("Tag", tagId, "status", "REGISTERED");
  assert.fieldEquals("Tag", tagId, "coinAddress", "null");

  clearStore();
});

test("ensureTag placeholder after a reverted getTagById writes REGISTERED", () => {
  clearStore();
  mockETSTokenGetTagById(
    DEFAULT_TAG_ID,
    DEFAULT_TAG_INPUT,
    DEFAULT_TAG_DISPLAY,
    DEFAULT_TAG_MACHINE_NAME,
    TAG_COIN_ADDRESS,
    CREATOR_ADDRESS,
    CHANNEL_ADDRESS,
    DEFAULT_TAG_CREATED_AT,
    true,
  );

  const tagId = DEFAULT_TAG_ID.toString();
  ensureTag(tagId, mockTagCreatedEvent());

  assert.fieldEquals("Tag", tagId, "status", "REGISTERED");
  assert.fieldEquals("Tag", tagId, "coinAddress", "null");
  assert.fieldEquals("Tag", tagId, "mintedAt", "0");

  clearStore();
});

test("TokenCreated enriches poolId/uri after TagCoinMinted", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());
  handleTagCoinMinted(mockTagCoinMintedEvent());
  handleTokenCreated(mockTokenCreatedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "uri", DEFAULT_TOKEN_METADATA);
  assert.fieldEquals("Tag", tagId, "poolId", DEFAULT_POOL_ID.toHexString());
  assert.fieldEquals("TagByPoolId", DEFAULT_POOL_ID.toHexString(), "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  clearStore();
});
