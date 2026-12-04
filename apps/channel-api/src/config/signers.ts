import type { ChannelApiConfig, ChannelApiSignerConfig, ChannelApiSignerKind } from "./index.js";
import { isProductionLikeChannelApiEnvironment } from "./index.js";

export type ChannelApiSignerIdentity = "submitter" | "treasury";

export interface NamedChannelApiSignerConfig extends ChannelApiSignerConfig {
  identity: ChannelApiSignerIdentity;
  kind: ChannelApiSignerKind;
  operationTimeoutMs: number;
  productionLike: boolean;
}

export interface ChannelApiSignerRuntimeOptions {
  operationTimeoutMs?: number;
}

export const CHANNEL_API_SIGNER_OPERATION_TIMEOUT_MS = 5_000;

export function getNamedChannelApiSignerConfig(
  config: ChannelApiConfig,
  identity: ChannelApiSignerIdentity,
  options: ChannelApiSignerRuntimeOptions = {},
): NamedChannelApiSignerConfig {
  const signerConfig: ChannelApiSignerConfig = config.identities[identity];

  return {
    ...signerConfig,
    identity,
    operationTimeoutMs: options.operationTimeoutMs ?? CHANNEL_API_SIGNER_OPERATION_TIMEOUT_MS,
    productionLike: isProductionLikeChannelApiEnvironment(config),
  };
}
