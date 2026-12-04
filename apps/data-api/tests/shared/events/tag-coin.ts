import { Address, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { Transfer } from "../../../src/generated/templates/TagCoin/ERC20";
import { UpdateImage } from "../../../src/generated/templates/TagCoinMetadata/ClankerToken";
import { buildBaseEvent } from "../event-base";
import { CREATOR_ADDRESS, DEFAULT_TRANSFER_VALUE, TAG_COIN_ADDRESS, UPDATE_TX_HASH } from "../fixtures";

export function mockTagCoinTransferEvent(
  from: Address,
  to: Address,
  value: GraphBigInt = DEFAULT_TRANSFER_VALUE,
  logIndex: i32 = 1,
): Transfer {
  const event = changetype<Transfer>(buildBaseEvent(TAG_COIN_ADDRESS, from, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("from", ethereum.Value.fromAddress(from)));
  event.parameters.push(new ethereum.EventParam("to", ethereum.Value.fromAddress(to)));
  event.parameters.push(new ethereum.EventParam("value", ethereum.Value.fromUnsignedBigInt(value)));
  return event;
}

export function mockTagCoinUpdateImageEvent(image: string, logIndex: i32 = 1): UpdateImage {
  const event = changetype<UpdateImage>(buildBaseEvent(TAG_COIN_ADDRESS, CREATOR_ADDRESS, UPDATE_TX_HASH, logIndex));
  event.parameters = new Array<ethereum.EventParam>();
  event.parameters.push(new ethereum.EventParam("image", ethereum.Value.fromString(image)));
  return event;
}
