import { Address,Bytes, BigInt as GraphBigInt, ethereum } from "@graphprotocol/graph-ts";
import { newMockEvent } from "matchstick-as/assembly/index";
import {
  DEFAULT_BLOCK_HASH,
  DEFAULT_BLOCK_NUMBER,
  DEFAULT_BLOCK_TIMESTAMP,
  DEFAULT_BLOOM,
  DEFAULT_GAS_PRICE,
  DEFAULT_GAS_USED,
} from "./fixtures";

export function buildReceipt(txHash: Bytes): ethereum.TransactionReceipt {
  return new ethereum.TransactionReceipt(
    txHash,
    GraphBigInt.fromI32(0),
    DEFAULT_BLOCK_HASH,
    DEFAULT_BLOCK_NUMBER,
    DEFAULT_GAS_USED,
    DEFAULT_GAS_USED,
    Address.zero(),
    new Array<ethereum.Log>(),
    GraphBigInt.fromI32(1),
    DEFAULT_BLOCK_HASH,
    DEFAULT_BLOOM,
  );
}

export function buildBaseEvent(
  contractAddress: Address,
  txFrom: Address,
  txHash: Bytes,
  logIndex: i32 = 1,
): ethereum.Event {
  const event = newMockEvent();
  event.address = contractAddress;
  event.logIndex = GraphBigInt.fromI32(logIndex);
  event.transactionLogIndex = GraphBigInt.fromI32(0);
  event.block.number = DEFAULT_BLOCK_NUMBER;
  event.block.timestamp = DEFAULT_BLOCK_TIMESTAMP;
  event.transaction.from = txFrom;
  event.transaction.hash = txHash;
  event.transaction.gasPrice = DEFAULT_GAS_PRICE;
  event.receipt = buildReceipt(txHash);
  return event;
}

export function withoutReceipt<T>(event: T): T {
  const typed = changetype<ethereum.Event>(event);
  typed.receipt = null;
  return event;
}
