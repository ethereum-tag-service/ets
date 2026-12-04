import type { Address, Hex, TransactionSerializable } from "viem";
import type { ChannelApiSignerKind } from "../config/index.js";
import type { NamedChannelApiSignerConfig } from "../config/signers.js";
import { type SubmitterSignerError, createSubmitterSignerError } from "./errors.js";
import type { SubmitterSigner, SubmitterSignerTypedDataDefinition } from "./types.js";

type RemoteSignerKind = Exclude<ChannelApiSignerKind, "hex">;

export interface RemoteSignerRequestContext {
  identity: NamedChannelApiSignerConfig["identity"];
  kind: RemoteSignerKind;
  remoteRef: string;
  remoteRegion: string;
}

export interface RemoteSignerBackend {
  getAddress(context: RemoteSignerRequestContext): Promise<Address>;
  signTransaction(context: RemoteSignerRequestContext, transaction: TransactionSerializable): Promise<Hex>;
  signTypedData(context: RemoteSignerRequestContext, typedData: SubmitterSignerTypedDataDefinition): Promise<Hex>;
}

export function assertRemoteContext(config: NamedChannelApiSignerConfig): RemoteSignerRequestContext {
  if (config.kind === "hex") {
    throw createSubmitterSignerError("misconfigured", config.identity, config.kind, "must use a remote signer kind");
  }

  if (!config.remoteRef) {
    throw createSubmitterSignerError("misconfigured", config.identity, config.kind, "is missing its remote reference");
  }

  if (!config.remoteRegion) {
    throw createSubmitterSignerError("misconfigured", config.identity, config.kind, "is missing its remote region");
  }

  return {
    identity: config.identity,
    kind: config.kind,
    remoteRef: config.remoteRef,
    remoteRegion: config.remoteRegion,
  };
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  timeoutError: SubmitterSignerError,
): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(timeoutError);
    }, timeoutMs);

    operation
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

function unavailableRemoteBackend(config: NamedChannelApiSignerConfig): never {
  throw createSubmitterSignerError("unavailable", config.identity, config.kind, "backend is not configured");
}

export function createRemoteSubmitterSigner(
  config: NamedChannelApiSignerConfig,
  backend?: RemoteSignerBackend,
): SubmitterSigner {
  const context = assertRemoteContext(config);

  async function runRemoteOperation<T>(operation: (activeBackend: RemoteSignerBackend) => Promise<T>): Promise<T> {
    if (!backend) {
      unavailableRemoteBackend(config);
    }

    try {
      return await withTimeout(
        operation(backend),
        config.operationTimeoutMs,
        createSubmitterSignerError(
          "timeout",
          config.identity,
          config.kind,
          `timed out after ${config.operationTimeoutMs}ms`,
        ),
      );
    } catch (error) {
      if (error instanceof Error && error.name === "SubmitterSignerError") {
        throw error;
      }

      throw createSubmitterSignerError("unavailable", config.identity, config.kind, "is unavailable", error);
    }
  }

  return {
    identity: config.identity,
    kind: config.kind,
    async getAddress() {
      return runRemoteOperation((activeBackend) => activeBackend.getAddress(context));
    },
    async signTransaction(transaction) {
      return runRemoteOperation((activeBackend) => activeBackend.signTransaction(context, transaction));
    },
    async signTypedData(typedData) {
      return runRemoteOperation((activeBackend) => activeBackend.signTypedData(context, typedData));
    },
  };
}
