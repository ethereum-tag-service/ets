import type { ChannelApiConfig } from "../config/index.js";
import {
  type ChannelApiSignerIdentity,
  type ChannelApiSignerRuntimeOptions,
  getNamedChannelApiSignerConfig,
} from "../config/signers.js";
import { createLocalSubmitterSigner } from "./local.js";
import { type RemoteSignerBackend, createRemoteSubmitterSigner } from "./remote.js";
import type { SubmitterSigner } from "./types.js";

export interface CreateSubmitterSignerOptions extends ChannelApiSignerRuntimeOptions {
  remoteBackend?: RemoteSignerBackend;
}

function createChannelApiSigner(
  config: ChannelApiConfig,
  identity: ChannelApiSignerIdentity,
  options: CreateSubmitterSignerOptions = {},
): SubmitterSigner {
  const signerConfig = getNamedChannelApiSignerConfig(config, identity, options);

  return signerConfig.kind === "hex"
    ? createLocalSubmitterSigner(signerConfig)
    : createRemoteSubmitterSigner(signerConfig, options.remoteBackend);
}

export function createSubmitterSigner(
  config: ChannelApiConfig,
  options: CreateSubmitterSignerOptions = {},
): SubmitterSigner {
  return createChannelApiSigner(config, "submitter", options);
}

export function createTreasurySigner(
  config: ChannelApiConfig,
  options: CreateSubmitterSignerOptions = {},
): SubmitterSigner {
  return createChannelApiSigner(config, "treasury", options);
}

export type { RemoteSignerBackend };
