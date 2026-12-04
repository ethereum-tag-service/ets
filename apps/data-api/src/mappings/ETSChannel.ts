import { ensureChannel } from "../entities/Channel";
import { refreshPolicyFromChain } from "../entities/ChannelApi";
import {
  ChannelApiPolicySet,
  ChannelOwnerChanged,
  ChannelPauseToggledByOwner,
  ChannelProfileSet,
  ETSChannel,
  OwnershipTransferred,
  Paused,
  Unpaused,
} from "../generated/templates/ETSChannel/ETSChannel";
import { stripControlCharacters } from "../utils/helpers";
import { logCritical } from "../utils/logCritical";

export function handleChannelPauseToggledByOwner(event: ChannelPauseToggledByOwner): void {
  const channel = ensureChannel(event.params.channelAddress, event);

  if (channel && event) {
    const contract = ETSChannel.bind(event.params.channelAddress);
    const isPausedByOwnerCall = contract.try_isPaused();
    if (isPausedByOwnerCall.reverted) {
      logCritical("isPausedByOwner reverted for {}", [event.params.channelAddress.toString()]);
      return;
    }

    channel.pausedByOwner = isPausedByOwnerCall.value;
    channel.save();
  }
}

export function handleChannelOwnerChanged(event: ChannelOwnerChanged): void {
  const channel = ensureChannel(event.params.channelAddress, event);

  if (channel && event) {
    const contract = ETSChannel.bind(event.params.channelAddress);
    const getOwnerCall = contract.try_getOwner();
    if (getOwnerCall.reverted) {
      logCritical("getOwnerCall reverted for {}", [event.params.channelAddress.toString()]);
      return;
    }
    channel.owner = getOwnerCall.value.toHex();
    channel.save();
  }
}

export function handleChannelApiPolicySet(event: ChannelApiPolicySet): void {
  ensureChannel(event.address, event);
  refreshPolicyFromChain(event.address, event.params.policy, event);
}

/**
 * Stores the channel URL and description carried by the event; no contract
 * call. Any channel owner can put any bytes in these strings, so control
 * characters (U+0000 included) are removed before storing. A value that is
 * empty in the event, or empty once they are removed, is stored as null.
 */
export function handleChannelProfileSet(event: ChannelProfileSet): void {
  const channel = ensureChannel(event.address, event);

  const url = stripControlCharacters(event.params.channelUrl);
  if (url.length > 0) {
    channel.url = url;
  } else {
    channel.url = null;
  }

  const description = stripControlCharacters(event.params.channelDescription);
  if (description.length > 0) {
    channel.description = description;
  } else {
    channel.description = null;
  }

  channel.save();
}

export function handleOwnershipTransferred(_event: OwnershipTransferred): void {}

export function handlePausedByOwner(_event: Paused): void {}

export function handleUnpausedByOwner(_event: Unpaused): void {}
