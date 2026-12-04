import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { NamedChannelApiSignerConfig } from "../config/signers.js";
import { createSubmitterSignerError } from "./errors.js";
import type { SubmitterSigner } from "./types.js";

function normalizeHexKey(value: string): Hex {
  return (value.startsWith("0x") ? value : `0x${value}`) as Hex;
}

export function createLocalSubmitterSigner(config: NamedChannelApiSignerConfig): SubmitterSigner {
  if (config.productionLike) {
    throw createSubmitterSignerError(
      "misconfigured",
      config.identity,
      config.kind,
      "cannot use raw private keys in staging/production",
    );
  }

  if (!config.localDevPrivateKey) {
    throw createSubmitterSignerError("misconfigured", config.identity, config.kind, "is missing its private key");
  }

  try {
    const account = privateKeyToAccount(normalizeHexKey(config.localDevPrivateKey));

    return {
      identity: config.identity,
      kind: config.kind,
      async getAddress() {
        return account.address;
      },
      async signTransaction(transaction) {
        return account.signTransaction(transaction);
      },
      async signTypedData(typedData) {
        return account.signTypedData(typedData as never) as Promise<Hex>;
      },
    };
  } catch (error) {
    throw createSubmitterSignerError(
      "misconfigured",
      config.identity,
      config.kind,
      "has an invalid private key",
      error,
    );
  }
}
