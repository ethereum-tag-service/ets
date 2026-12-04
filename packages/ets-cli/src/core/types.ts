import type { Address, Chain, PublicClient } from "viem";
import type { ConfiguredWalletClient } from "../utils/wallet.js";

/**
 * Contract addresses resolved from deployment artifacts.
 */
export interface ContractAddresses {
  accessControls: Address;
  token: Address;
  target: Address;
  core: Address;
  channelFactory: Address;
}

/**
 * Block explorer metadata for a network.
 */
export interface ExplorerConfig {
  baseUrl: string;
  txUrl: (hash: string) => string;
  tokenUrl: (address: string) => string;
  addressUrl: (address: string) => string;
}

/**
 * Read-only CLI context — available for all commands.
 * Does not require PRIVATE_KEY.
 */
export interface ReadContext {
  readonly network: string;
  readonly chainId: number;
  readonly chainName: string;
  readonly chain: Chain;
  readonly rpcUrl: string;
  readonly publicClient: PublicClient;
  readonly contracts: ContractAddresses;
  readonly explorer: ExplorerConfig | null;
  readonly subgraphUrl: string | null;
  readonly deploymentBlock: bigint;
  readonly debug: boolean;
}

/**
 * Write-capable CLI context — extends ReadContext with wallet/signer.
 * Requires PRIVATE_KEY.
 */
export interface WriteContext extends ReadContext {
  readonly walletClient: ConfiguredWalletClient;
  readonly account: Address;
}

/**
 * Union type for command handlers that may or may not need a signer.
 */
export type CliContext = ReadContext | WriteContext;

/**
 * Type guard: does this context have write capabilities?
 */
export function isWriteContext(ctx: CliContext): ctx is WriteContext {
  return "walletClient" in ctx;
}
