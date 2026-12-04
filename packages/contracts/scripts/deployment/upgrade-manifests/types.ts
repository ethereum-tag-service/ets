/**
 * Upgrade manifest type definitions.
 *
 * An upgrade manifest describes WHAT to upgrade. The driver (upgrade-driver.ts)
 * handles HOW to upgrade: deploying implementations, calling upgrade functions,
 * running pre/post checks, and handling fork-specific concerns.
 */

import type { Abi, Address, Hex } from "viem";

/** A contract implementation to deploy */
export interface ImplementationDeploy {
  /** Human-readable name (e.g., "ETSToken") */
  name: string;
  /** Solidity file name (e.g., "ETSToken.sol"). Defaults to `${name}.sol` */
  solFile?: string;
  /** Artifact subdirectory override. By default, looks in `artifacts/contracts/` */
  artifactSubdir?: string;
}

/** Upgrade a UUPS proxy via upgradeToAndCall or upgradeTo */
export interface ProxyUpgrade {
  type: "proxy";
  /** Proxy address (resolved at runtime from deployments.ts key) */
  proxyKey: string;
  /** Name of the new implementation (must match an entry in `implementations`) */
  implementationName: string;
  /** If set, calls upgradeToAndCall with this init function */
  initFunction?: string;
  /** ABI-encoded arguments for the init function (built by manifest's buildInitArgs) */
  initArgs?: readonly unknown[];
}

/** Upgrade a beacon (e.g., UpgradeableBeacon.update) */
export interface BeaconUpgrade {
  type: "beacon";
  /** Beacon address (resolved at runtime from deployments.ts key) */
  beaconKey: string;
  /** Name of the new implementation (must match an entry in `implementations`) */
  implementationName: string;
  /** Function name on beacon to call (default: "update") */
  method?: string;
}

export type UpgradeStep = ProxyUpgrade | BeaconUpgrade;

/** Post-upgrade contract call (e.g., config setter) */
export interface PostUpgradeCall {
  /** Contract ABI to use (e.g., "ETSToken") */
  contractName: string;
  /** Address key in deployments.ts (e.g., "token") */
  addressKey: string;
  /** Function name to call */
  functionName: string;
  /** Arguments for the function */
  args?: readonly unknown[];
}

/** Complete upgrade manifest */
export interface UpgradeManifest {
  /** Human-readable upgrade name (e.g., "mint-tag-coin") */
  name: string;
  /** Description of what this upgrade does */
  description: string;
  /** New implementations to deploy */
  implementations: ImplementationDeploy[];
  /** Ordered upgrade steps */
  upgrades: UpgradeStep[];
  /**
   * Build init arguments at runtime (has access to params, addresses, etc.).
   * Called once before upgrade steps execute. Returns a map of
   * implementationName → initArgs for any upgradeToAndCall steps.
   */
  buildInitArgs?: (context: ManifestContext) => Record<string, readonly unknown[]>;
  /**
   * Build optional post-upgrade calls (e.g., set config values).
   * Called after upgrade steps execute and before verify hooks.
   */
  buildPostUpgradeCalls?: (context: ManifestContext) => PostUpgradeCall[];
  /** Post-upgrade verification checks */
  verify?: (context: VerifyContext) => Promise<void>;
}

/** Context passed to buildInitArgs */
export interface ManifestContext {
  /** Parsed upgrade parameters JSON */
  params: Record<string, any>;
  /** Contract addresses from deployments.ts */
  addresses: Record<string, string | undefined>;
  /** Chain ID */
  chainId: number;
}

/** Context passed to verify */
export interface VerifyContext extends ManifestContext {
  /** viem public client for reading chain state */
  publicClient: any;
  /** Map of implementation name → deployed address */
  deployedImpls: Record<string, Address>;
  /** Artifact loader */
  loadArtifact: (name: string, solFile?: string) => { abi: Abi; bytecode: Hex };
}
