import type { TransactionSerializable } from "viem";
import type { ChannelApiConfig } from "../config/index.js";
import { getSafeSubmitterSignerMessage, getSubmitterSignerErrorCode } from "./errors.js";
import {
  type CreateSubmitterSignerOptions,
  type RemoteSignerBackend,
  createSubmitterSigner,
  createTreasurySigner,
} from "./factory.js";

export type ChannelApiDependencyStatus = "ok" | "error" | "skipped";

export interface ChannelApiDependencyCheck {
  status: ChannelApiDependencyStatus;
  latencyMs: number;
  message?: string;
  reason?: "misconfigured" | "timeout" | "unavailable";
}

export interface ChannelApiSignerHealthReport {
  status: "ok" | "error";
  submitter: ChannelApiDependencyCheck;
  treasury: ChannelApiDependencyCheck;
}

function createReadinessProbeTransaction(address: `0x${string}`, chainId: number): TransactionSerializable {
  return {
    type: "eip1559",
    chainId,
    to: address,
    value: 0n,
    gas: 21_000n,
    nonce: 0,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
  };
}

async function checkSigner(
  config: ChannelApiConfig,
  identity: "submitter" | "treasury",
  options: CreateSubmitterSignerOptions,
): Promise<ChannelApiDependencyCheck> {
  const startedAt = Date.now();

  try {
    const signer =
      identity === "submitter" ? createSubmitterSigner(config, options) : createTreasurySigner(config, options);
    const address = await signer.getAddress();
    await signer.signTransaction(createReadinessProbeTransaction(address, config.blockchain.chainId));

    return {
      status: "ok",
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const kind = config.identities[identity].kind;
    return {
      status: "error",
      latencyMs: Date.now() - startedAt,
      reason: getSubmitterSignerErrorCode(error),
      message: getSafeSubmitterSignerMessage(error, identity, kind),
    };
  }
}

export interface CheckChannelApiSignerHealthOptions extends CreateSubmitterSignerOptions {
  remoteBackend?: RemoteSignerBackend;
}

export async function checkChannelApiSignerHealth(
  config: ChannelApiConfig,
  options: CheckChannelApiSignerHealthOptions = {},
): Promise<ChannelApiSignerHealthReport> {
  const [submitter, treasury] = await Promise.all([
    checkSigner(config, "submitter", options),
    checkSigner(config, "treasury", options),
  ]);

  return {
    status: submitter.status === "ok" && treasury.status === "ok" ? "ok" : "error",
    submitter,
    treasury,
  };
}
