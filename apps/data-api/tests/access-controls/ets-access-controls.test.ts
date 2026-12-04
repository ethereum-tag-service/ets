import {Address, Bytes } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensureRelease } from "../../src/entities/Release";
import {
  handleChannelAdded,
  handleChannelToggled,
  handleInitialized,
  handlePlatformSet,
  handleReleaseAddressesEmitted,
  handleRoleGranted,
  handleRoleRevoked,
} from "../../src/mappings/ETSAccessControls";
import { ZERO_ADDRESS } from "../../src/utils/constants";
import {
  mockETSAccessControlsChannelAddressFromName,
  mockETSAccessControlsChannelLocked,
  mockETSChannelPaused,
} from "../shared/contract-mocks";
import {
  mockAccessControlsInitializedEvent,
  mockChannelAddedEvent,
  mockChannelLockToggledEvent,
  mockPlatformSetEvent,
  mockReleaseAddressesEmittedEvent,
  mockRoleGrantedEvent,
  mockRoleRevokedEvent,
} from "../shared/events/ets-access-controls";
import {
  ADMIN_ADDRESS,
  CHANNEL_ADDRESS,
  CHANNEL_OWNER_ADDRESS,
  CREATOR_ADDRESS,
  DEFAULT_BLOCK_TIMESTAMP,
  DEFAULT_CHANNEL_NAME,
  ETS_ACCESS_CONTROLS_ADDRESS,
  ETS_ADDRESS,
  ETS_TARGET_ADDRESS,
  ETS_TOKEN_ADDRESS,
  PLATFORM_ADDRESS,
  RELAYER_ADDRESS,
  TAGGER_ADDRESS,
  WETH_ADDRESS,
} from "../shared/fixtures";

const DEFAULT_ADMIN_ROLE = Bytes.fromHexString("0x0000000000000000000000000000000000000000000000000000000000000000");
const CHANNEL_ROLE_ADMIN = Bytes.fromHexString("0xceef0c25ed6578df50c5ed05e86b9a2fbef843ddc8e477a6712c47ac29939361");

function setupChannelAdded(
  channel: Address = CHANNEL_ADDRESS,
  name: string = DEFAULT_CHANNEL_NAME,
  owner: Address = CHANNEL_OWNER_ADDRESS,
  creator: Address = CREATOR_ADDRESS,
  locked: bool = false,
  paused: bool = false,
  logIndex: i32 = 1,
): void {
  mockETSAccessControlsChannelLocked(channel, locked);
  mockETSChannelPaused(channel, paused);
  handleChannelAdded(mockChannelAddedEvent(channel, name, owner, creator, logIndex));
}

function mockCriticalChannelsUnregistered(): void {
  mockETSAccessControlsChannelAddressFromName("ETSChannel", Address.zero());
  mockETSAccessControlsChannelAddressFromName("t4.ag", Address.zero());
  mockETSAccessControlsChannelAddressFromName("t4ag", Address.zero());
  mockETSAccessControlsChannelAddressFromName("Tagcaster", Address.zero());
  mockETSAccessControlsChannelAddressFromName("TestChannel1", Address.zero());
  mockETSAccessControlsChannelAddressFromName("TestChannel2", Address.zero());
}

// ── Release + Platform bootstrap ─────────────────────────────────────────────

test("handleInitialized updates ETSAccessControls version and date", () => {
  clearStore();

  const release = ensureRelease();
  release.etsAccessControls = ZERO_ADDRESS;
  release.etsAccessControlsVersion = DEFAULT_BLOCK_TIMESTAMP.minus(DEFAULT_BLOCK_TIMESTAMP);
  release.etsAccessControlsVersionDate = DEFAULT_BLOCK_TIMESTAMP.minus(DEFAULT_BLOCK_TIMESTAMP);
  release.save();

  handleInitialized(mockAccessControlsInitializedEvent(3));

  assert.fieldEquals("Release", "ETSRelease", "etsAccessControls", ETS_ACCESS_CONTROLS_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsAccessControlsVersion", "3");
  assert.fieldEquals("Release", "ETSRelease", "etsAccessControlsVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());

  clearStore();
});

test("handlePlatformSet updates platform address", () => {
  clearStore();

  handlePlatformSet(mockPlatformSetEvent(PLATFORM_ADDRESS));

  assert.fieldEquals("Platform", "ETSPlatform", "address", PLATFORM_ADDRESS.toHexString());

  clearStore();
});

test("handleReleaseAddressesEmitted updates release addresses and timestamps", () => {
  clearStore();

  const release = ensureRelease();
  release.ets = ZERO_ADDRESS;
  release.etsAccessControls = ZERO_ADDRESS;
  release.etsToken = ZERO_ADDRESS;
  release.etsTarget = ZERO_ADDRESS;
  release.weth = ZERO_ADDRESS;
  release.save();

  mockCriticalChannelsUnregistered();
  handleReleaseAddressesEmitted(mockReleaseAddressesEmittedEvent());

  assert.fieldEquals("Release", "ETSRelease", "ets", ETS_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsAccessControls", ETS_ACCESS_CONTROLS_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsToken", ETS_TOKEN_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsTarget", ETS_TARGET_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "weth", WETH_ADDRESS.toHexString());
  assert.fieldEquals("Release", "ETSRelease", "etsVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals("Release", "ETSRelease", "etsAccessControlsVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals("Release", "ETSRelease", "etsTokenVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals("Release", "ETSRelease", "etsTargetVersionDate", DEFAULT_BLOCK_TIMESTAMP.toString());

  clearStore();
});

// ── Channel creation + toggles ───────────────────────────────────────────────

test("handleChannelAdded creates channel from fat event data and updates counts", () => {
  clearStore();

  const channelName = "Fat Event Channel";
  setupChannelAdded(CHANNEL_ADDRESS, channelName, CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, true, true);

  const channelId = CHANNEL_ADDRESS.toHexString();
  assert.fieldEquals("Channel", channelId, "name", channelName);
  assert.fieldEquals("Channel", channelId, "owner", CHANNEL_OWNER_ADDRESS.toHexString());
  assert.fieldEquals("Channel", channelId, "creator", CREATOR_ADDRESS.toHexString());
  assert.fieldEquals("Channel", channelId, "lockedByProtocol", "true");
  assert.fieldEquals("Channel", channelId, "pausedByOwner", "true");
  assert.fieldEquals("Channel", channelId, "ownerUser", CHANNEL_OWNER_ADDRESS.toHexString());
  assert.fieldEquals("Channel", channelId, "creatorUser", CREATOR_ADDRESS.toHexString());
  assert.fieldEquals("Channel", channelId, "provenanceTier", "UNCONFIGURED");
  assert.fieldEquals("Channel", channelId, "acceptedAttributionModes", "[]");

  assert.fieldEquals("User", CHANNEL_OWNER_ADDRESS.toHexString(), "isChannelOwner", "true");
  assert.fieldEquals("User", CHANNEL_OWNER_ADDRESS.toHexString(), "channelsOwned", "1");
  assert.fieldEquals("User", CREATOR_ADDRESS.toHexString(), "channelsCreated", "1");

  assert.fieldEquals("Platform", "ETSPlatform", "channelCountLifetime", "1");
  assert.fieldEquals("Platform", "ETSPlatform", "channelCountActive", "1");

  assert.dataSourceExists("ETSChannel", channelId);

  clearStore();
});

test("handleChannelAdded ignores duplicate events without overwriting channel", () => {
  clearStore();

  setupChannelAdded(CHANNEL_ADDRESS, "Original", CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, false, false, 1);
  setupChannelAdded(CHANNEL_ADDRESS, "Duplicate", RELAYER_ADDRESS, TAGGER_ADDRESS, false, false, 2);

  const channelId = CHANNEL_ADDRESS.toHexString();
  assert.fieldEquals("Channel", channelId, "name", "Original");
  assert.fieldEquals("Channel", channelId, "owner", CHANNEL_OWNER_ADDRESS.toHexString());
  assert.fieldEquals("Channel", channelId, "creator", CREATOR_ADDRESS.toHexString());

  clearStore();
});

test("handleChannelAdded falls back when channel lock or pause calls revert", () => {
  clearStore();

  mockETSAccessControlsChannelLocked(CHANNEL_ADDRESS, false, true);
  mockETSChannelPaused(CHANNEL_ADDRESS, false, true);
  handleChannelAdded(mockChannelAddedEvent(CHANNEL_ADDRESS, DEFAULT_CHANNEL_NAME));

  const channelId = CHANNEL_ADDRESS.toHexString();
  assert.fieldEquals("Channel", channelId, "lockedByProtocol", "false");
  assert.fieldEquals("Channel", channelId, "pausedByOwner", "false");

  clearStore();
});

test("handleChannelToggled flips lock state and adjusts active counts", () => {
  clearStore();

  setupChannelAdded(CHANNEL_ADDRESS, DEFAULT_CHANNEL_NAME, CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, false, false);

  const toggleEvent = mockChannelLockToggledEvent(CHANNEL_ADDRESS, 5);
  handleChannelToggled(toggleEvent);
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "lockedByProtocol", "true");
  assert.fieldEquals("Platform", "ETSPlatform", "channelCountActive", "0");

  handleChannelToggled(mockChannelLockToggledEvent(CHANNEL_ADDRESS, 6));
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "lockedByProtocol", "false");
  assert.fieldEquals("Platform", "ETSPlatform", "channelCountActive", "1");

  clearStore();
});

// ── Roles ────────────────────────────────────────────────────────────────────

test("handleRoleGranted creates Administrator and ChannelAdmin entities", () => {
  clearStore();

  handleRoleGranted(mockRoleGrantedEvent(DEFAULT_ADMIN_ROLE, ADMIN_ADDRESS, ADMIN_ADDRESS, 10));
  handleRoleGranted(mockRoleGrantedEvent(CHANNEL_ROLE_ADMIN, CHANNEL_OWNER_ADDRESS, ADMIN_ADDRESS, 11));

  assert.fieldEquals("Administrator", ADMIN_ADDRESS.toHexString(), "firstSeen", DEFAULT_BLOCK_TIMESTAMP.toString());
  assert.fieldEquals(
    "ChannelAdmin",
    CHANNEL_OWNER_ADDRESS.toHexString(),
    "firstSeen",
    DEFAULT_BLOCK_TIMESTAMP.toString(),
  );

  clearStore();
});

test("handleRoleRevoked removes Administrator and ChannelAdmin safely", () => {
  clearStore();

  handleRoleRevoked(mockRoleRevokedEvent(DEFAULT_ADMIN_ROLE, ADMIN_ADDRESS, ADMIN_ADDRESS, 20));
  handleRoleRevoked(mockRoleRevokedEvent(CHANNEL_ROLE_ADMIN, CHANNEL_OWNER_ADDRESS, ADMIN_ADDRESS, 21));

  assert.notInStore("Administrator", ADMIN_ADDRESS.toHexString());
  assert.notInStore("ChannelAdmin", CHANNEL_OWNER_ADDRESS.toHexString());

  clearStore();
});
