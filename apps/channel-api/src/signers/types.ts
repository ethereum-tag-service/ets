import type { Address, Hex, TransactionSerializable, TypedData, TypedDataDomain } from "viem";
import type { ChannelApiSignerKind } from "../config/index.js";
import type { ChannelApiSignerIdentity } from "../config/signers.js";

export interface SubmitterSignerTypedDataDefinition {
  domain: TypedDataDomain;
  message: Record<string, unknown>;
  primaryType: string;
  types: TypedData;
}

export interface SubmitterSigner {
  readonly identity: ChannelApiSignerIdentity;
  readonly kind: ChannelApiSignerKind;
  getAddress(): Promise<Address>;
  signTransaction(transaction: TransactionSerializable): Promise<Hex>;
  signTypedData(typedData: SubmitterSignerTypedDataDefinition): Promise<Hex>;
}
