import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { handleTokenCreated } from "../../src/mappings/ClankerFactory";
import { handleTagCreated } from "../../src/mappings/ETSToken";
import { Tag } from "../../src/generated/schema";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
} from "../shared/contract-mocks";
import { mockTokenCreatedEvent } from "../shared/events/clanker";
import { mockTagCreatedEvent } from "../shared/events/ets-token";
import {
  DEFAULT_POOL_ID,
  DEFAULT_TAG_ID,
  DEFAULT_TOKEN_METADATA,
  TAG_COIN_ADDRESS,
  TOKEN_CREATED_TX_HASH,
} from "../shared/fixtures";

function setupChannelMocks(): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked();
  mockETSChannelOwner();
  mockETSChannelCreator();
  mockETSChannelPaused();
}

function assertTagCoinUnset(tagId: string): void {
  const tag = Tag.load(tagId);
  if (tag === null) {
    throw new Error("Expected Tag to exist");
  }
  if (changetype<i32>((tag as Tag).coinAddress) !== 0) {
    throw new Error("Expected Tag.coinAddress to remain unset");
  }
}

test("handleTokenCreated ignores non-ETS tokens", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  const nonEtsContext = '{"interface":"NOT","messageId":"808"}';
  handleTokenCreated(mockTokenCreatedEvent(1, TAG_COIN_ADDRESS, nonEtsContext));

  const tagId = DEFAULT_TAG_ID.toString();
  assertTagCoinUnset(tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "0");

  clearStore();
});

test("handleTokenCreated skips malformed or empty context", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  handleTokenCreated(mockTokenCreatedEvent(1, TAG_COIN_ADDRESS, "not-json"));
  handleTokenCreated(mockTokenCreatedEvent(2, TAG_COIN_ADDRESS, ""));

  const tagId = DEFAULT_TAG_ID.toString();
  assertTagCoinUnset(tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "0");

  clearStore();
});

test("handleTokenCreated requires messageId", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  const missingMessageId = '{"interface":"ETS","platform":"Ethereum Tag Service"}';
  handleTokenCreated(mockTokenCreatedEvent(1, TAG_COIN_ADDRESS, missingMessageId));

  const tagId = DEFAULT_TAG_ID.toString();
  assertTagCoinUnset(tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "0");

  clearStore();
});

test("handleTokenCreated skips missing tag lookups", () => {
  clearStore();

  const context = '{"interface":"ETS","messageId":"9999"}';
  handleTokenCreated(mockTokenCreatedEvent(1, TAG_COIN_ADDRESS, context));

  assert.notInStore("Tag", "9999");
  assert.notInStore("TagByCoinAddress", TAG_COIN_ADDRESS.toHexString().toLowerCase());
  assert.notInStore("TagByPoolId", DEFAULT_POOL_ID.toHexString());
  assert.notInStore("Platform", "ETSPlatform");

  clearStore();
});

test("handleTokenCreated enriches tags and creates templates (TokenCreated before TagCoinDeployed)", () => {
  clearStore();
  setupChannelMocks();

  handleTagCreated(mockTagCreatedEvent());

  handleTokenCreated(mockTokenCreatedEvent());

  const tagId = DEFAULT_TAG_ID.toString();
  const coinId = TAG_COIN_ADDRESS.toHexString().toLowerCase();

  assert.fieldEquals("Tag", tagId, "coinAddress", coinId);
  assert.fieldEquals("Tag", tagId, "status", "TOKENIZED");
  assert.fieldEquals("Tag", tagId, "mintTxHash", TOKEN_CREATED_TX_HASH.toHexString());
  assert.fieldEquals("Tag", tagId, "uri", DEFAULT_TOKEN_METADATA);
  assert.fieldEquals("Tag", tagId, "poolId", DEFAULT_POOL_ID.toHexString());

  assert.fieldEquals("TagByCoinAddress", coinId, "tag", tagId);
  assert.fieldEquals("TagByPoolId", DEFAULT_POOL_ID.toHexString(), "tag", tagId);
  assert.fieldEquals("Platform", "ETSPlatform", "mintedTagCount", "1");

  assert.dataSourceExists("TagCoin", TAG_COIN_ADDRESS.toHexString());
  assert.dataSourceExists("TagCoinMetadata", TAG_COIN_ADDRESS.toHexString());

  clearStore();
});
