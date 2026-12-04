import { Address } from "@graphprotocol/graph-ts";
import { assert, clearStore, test } from "matchstick-as/assembly/index";
import { ensureChannel } from "../../src/entities/Channel";
import { Channel } from "../../src/generated/schema";
import {
  handleChannelOwnerChanged,
  handleChannelPauseToggledByOwner,
  handleChannelProfileSet,
  handleOwnershipTransferred,
  handlePausedByOwner,
  handleUnpausedByOwner,
} from "../../src/mappings/ETSChannel";
import { ZERO_ADDRESS } from "../../src/utils/constants";
import { stripControlCharacters } from "../../src/utils/helpers";
import {
  mockETSAccessControlsChannelLocked,
  mockETSAccessControlsChannelName,
  mockETSChannelCreator,
  mockETSChannelOwner,
  mockETSChannelPaused,
} from "../shared/contract-mocks";
import {
  mockETSChannelOwnerChangedEvent,
  mockETSChannelPauseToggledByOwnerEvent,
  mockETSChannelProfileSetEvent,
  mockETSOwnershipTransferredEvent,
  mockETSPausedEvent,
  mockETSUnpausedEvent,
} from "../shared/events/ets-channel";
import { CHANNEL_ADDRESS, CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, RELAYER_ADDRESS } from "../shared/fixtures";

function setupChannelMocks(
  owner: Address = CHANNEL_OWNER_ADDRESS,
  creator: Address = CREATOR_ADDRESS,
  paused: bool = false,
  locked: bool = false,
): void {
  mockETSAccessControlsChannelName();
  mockETSAccessControlsChannelLocked(CHANNEL_ADDRESS, locked);
  mockETSChannelOwner(CHANNEL_ADDRESS, owner);
  mockETSChannelCreator(CHANNEL_ADDRESS, creator);
  mockETSChannelPaused(CHANNEL_ADDRESS, paused);
}

// Test 1: owner change uses contract value

test("handleChannelOwnerChanged updates owner from contract", () => {
  clearStore();
  setupChannelMocks(CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, false);

  const event = mockETSChannelOwnerChangedEvent();
  ensureChannel(CHANNEL_ADDRESS, event);

  mockETSChannelOwner(CHANNEL_ADDRESS, RELAYER_ADDRESS);
  handleChannelOwnerChanged(event);

  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "owner", RELAYER_ADDRESS.toHexString());

  clearStore();
});

// Test 2: pause toggle updates pausedByOwner

test("handleChannelPauseToggledByOwner updates pause flag", () => {
  clearStore();
  setupChannelMocks(CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, false);

  const event = mockETSChannelPauseToggledByOwnerEvent();
  ensureChannel(CHANNEL_ADDRESS, event);

  mockETSChannelPaused(CHANNEL_ADDRESS, true);
  handleChannelPauseToggledByOwner(event);

  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "pausedByOwner", "true");

  clearStore();
});

// Test 3: reverted contract calls fall back safely

test("owner and pause reverts preserve existing state via early return", () => {
  clearStore();
  setupChannelMocks(CHANNEL_OWNER_ADDRESS, CREATOR_ADDRESS, true);

  const pauseEvent = mockETSChannelPauseToggledByOwnerEvent();
  ensureChannel(CHANNEL_ADDRESS, pauseEvent);

  // Revert: handler returns early, pausedByOwner stays at value set by ensureChannel (true)
  mockETSChannelPaused(CHANNEL_ADDRESS, true, true);
  handleChannelPauseToggledByOwner(pauseEvent);
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "pausedByOwner", "true");

  // Revert: handler returns early, owner stays at value set by ensureChannel
  mockETSChannelOwner(CHANNEL_ADDRESS, CHANNEL_OWNER_ADDRESS, true);
  handleChannelOwnerChanged(mockETSChannelOwnerChangedEvent(CHANNEL_ADDRESS, 2));
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "owner", CHANNEL_OWNER_ADDRESS.toHexString());

  clearStore();
});

// Test 4: no-op handlers stay non mutating

test("no-op template handlers stay non mutating", () => {
  clearStore();

  handleOwnershipTransferred(mockETSOwnershipTransferredEvent());
  handlePausedByOwner(mockETSPausedEvent());
  handleUnpausedByOwner(mockETSUnpausedEvent());

  assert.notInStore("Channel", CHANNEL_ADDRESS.toHexString());
  assert.notInStore("User", CHANNEL_OWNER_ADDRESS.toHexString());

  clearStore();
});

// Test 5: a new channel has no profile

test("a channel starts with null url and description", () => {
  clearStore();
  setupChannelMocks();

  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  // Neither field has been written, so read the entity rather than the stored fields.
  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assert.assertNotNull(channel);
  assert.assertNull(channel!.url);
  assert.assertNull(channel!.description);

  clearStore();
});

// Test 6: profile event values are stored as emitted

test("handleChannelProfileSet stores url and description from the event", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/channel", "Bookmarks from the reading group"));

  const id = CHANNEL_ADDRESS.toHexString();
  assert.fieldEquals("Channel", id, "url", "https://example.com/channel");
  assert.fieldEquals("Channel", id, "description", "Bookmarks from the reading group");
  assert.fieldEquals("Channel", id, "name", "ETS Test Channel");
  assert.fieldEquals("Channel", id, "owner", CHANNEL_OWNER_ADDRESS.toHexString());

  clearStore();
});

// Test 7: a later event replaces both values

test("handleChannelProfileSet replaces both values", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/a", "First"));
  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/b", "Second", CHANNEL_ADDRESS, 2));

  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "url", "https://example.com/b");
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "description", "Second");

  clearStore();
});

// Test 8: an empty string in the event clears the value to null

test("handleChannelProfileSet stores an empty string as null", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());
  const id = CHANNEL_ADDRESS.toHexString();

  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/a", "First"));

  // Only the description is cleared.
  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/a", "", CHANNEL_ADDRESS, 2));
  assert.fieldEquals("Channel", id, "url", "https://example.com/a");
  assert.fieldEquals("Channel", id, "description", "null");

  // Only the URL is cleared.
  handleChannelProfileSet(mockETSChannelProfileSetEvent("", "Second", CHANNEL_ADDRESS, 3));
  assert.fieldEquals("Channel", id, "url", "null");
  assert.fieldEquals("Channel", id, "description", "Second");

  // Both are cleared.
  handleChannelProfileSet(mockETSChannelProfileSetEvent("", "", CHANNEL_ADDRESS, 4));
  assert.fieldEquals("Channel", id, "url", "null");
  assert.fieldEquals("Channel", id, "description", "null");

  clearStore();
});

// Test 9: multi-byte UTF-8 survives unchanged

test("handleChannelProfileSet keeps multi-byte UTF-8 text", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/日本", "Café 日本語"));

  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "url", "https://example.com/日本");
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "description", "Café 日本語");

  clearStore();
});

// Test 10: the event is self-contained; a channel first seen at the event is still created

test("handleChannelProfileSet creates the channel when it is first seen at the event", () => {
  clearStore();
  setupChannelMocks();

  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/first", "First seen here"));

  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "url", "https://example.com/first");
  assert.fieldEquals("Channel", CHANNEL_ADDRESS.toHexString(), "description", "First seen here");

  clearStore();
});

// Tests 11-15: any channel owner can put any bytes in the profile strings.

const NUL = String.fromCharCode(0);
const TAB = String.fromCharCode(9);
const LINE_FEED = String.fromCharCode(10);
const CARRIAGE_RETURN = String.fromCharCode(13);
const ESCAPE = String.fromCharCode(27);
const UNIT_SEPARATOR = String.fromCharCode(31);
const DELETE = String.fromCharCode(127);
// C1 controls: next line (U+0085) and the one-character form of ESC [ (U+009B).
const NEXT_LINE = String.fromCharCode(0x85);
const CONTROL_SEQUENCE_INTRODUCER = String.fromCharCode(0x9b);
const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);

test("stripControlCharacters removes U+0000 to U+001F and U+007F to U+009F and nothing else", () => {
  assert.stringEquals(stripControlCharacters(""), "");
  assert.stringEquals(stripControlCharacters("plain text"), "plain text");
  assert.stringEquals(stripControlCharacters(`${NUL}a${NUL}b${NUL}`), "ab");
  assert.stringEquals(stripControlCharacters(NUL.concat(NUL)), "");

  let everyControl = "";
  for (let code = 0; code <= 31; code++) {
    everyControl = everyControl.concat(String.fromCharCode(code)).concat("x");
  }
  // DEL and the 32 C1 controls, U+007F to U+009F.
  for (let code = 0x7f; code <= 0x9f; code++) {
    everyControl = everyControl.concat(String.fromCharCode(code)).concat("y");
  }
  assert.stringEquals(stripControlCharacters(everyControl), "x".repeat(32).concat("y".repeat(33)));

  // The neighbours of the removed ranges are kept: space (U+0020), ~ (U+007E),
  // no-break space (U+00A0).
  const neighbours = " ~".concat(String.fromCharCode(0xa0));
  assert.stringEquals(stripControlCharacters(neighbours), neighbours);

  // Multi-byte text, an emoji (a surrogate pair) and U+FFFD are kept.
  const text = "Café 日本語 😀 ".concat(REPLACEMENT_CHARACTER);
  assert.stringEquals(stripControlCharacters(text), text);

  // Bidirectional and other format characters are kept: right-to-left
  // override (U+202E), zero-width space (U+200B), byte order mark (U+FEFF).
  const format = "a"
    .concat(String.fromCharCode(0x202e))
    .concat("b")
    .concat(String.fromCharCode(0x200b))
    .concat(String.fromCharCode(0xfeff));
  assert.stringEquals(stripControlCharacters(format), format);
});

test("handleChannelProfileSet removes U+0000 from both values", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  handleChannelProfileSet(
    mockETSChannelProfileSetEvent(
      `${NUL}https://example.com/${NUL}channel${NUL}`,
      `Bookmarks${NUL} from the reading group${NUL}`,
    ),
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assert.assertNotNull(channel);
  assert.stringEquals(channel!.url!, "https://example.com/channel");
  assert.stringEquals(channel!.description!, "Bookmarks from the reading group");
  assert.assertTrue(channel!.url!.indexOf(NUL) == -1);
  assert.assertTrue(channel!.description!.indexOf(NUL) == -1);

  clearStore();
});

test("handleChannelProfileSet removes the other control characters", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  handleChannelProfileSet(
    mockETSChannelProfileSetEvent(
      `https://example.com/${CARRIAGE_RETURN}${LINE_FEED}a${TAB}b${DELETE}${NEXT_LINE}`,
      `Line one${LINE_FEED}line two${ESCAPE}[31m red${UNIT_SEPARATOR}${CONTROL_SEQUENCE_INTRODUCER}32m green`,
    ),
  );

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assert.assertNotNull(channel);
  assert.stringEquals(channel!.url!, "https://example.com/ab");
  assert.stringEquals(channel!.description!, "Line oneline two[31m red32m green");

  clearStore();
});

test("handleChannelProfileSet stores null when a value holds only control characters", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());
  const id = CHANNEL_ADDRESS.toHexString();

  handleChannelProfileSet(mockETSChannelProfileSetEvent("https://example.com/a", "First"));
  handleChannelProfileSet(
    mockETSChannelProfileSetEvent(NUL.concat(NUL), `${LINE_FEED}${TAB}${NUL}`, CHANNEL_ADDRESS, 2),
  );

  assert.fieldEquals("Channel", id, "url", "null");
  assert.fieldEquals("Channel", id, "description", "null");

  clearStore();
});

test("handleChannelProfileSet keeps U+FFFD, which stands for bytes that were not valid UTF-8", () => {
  clearStore();
  setupChannelMocks();
  ensureChannel(CHANNEL_ADDRESS, mockETSChannelOwnerChangedEvent());

  const url = "https://example.com/".concat(REPLACEMENT_CHARACTER);
  const description = REPLACEMENT_CHARACTER.concat(" broken ").concat(REPLACEMENT_CHARACTER);
  handleChannelProfileSet(mockETSChannelProfileSetEvent(url, description));

  const channel = Channel.load(CHANNEL_ADDRESS.toHexString());
  assert.assertNotNull(channel);
  assert.stringEquals(channel!.url!, url);
  assert.stringEquals(channel!.description!, description);

  clearStore();
});
