#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contractsDir = path.join(__dirname, "../..");

interface DeployedAddresses {
  [key: string]: string;
}

interface NetworkConfig {
  chainId: number;
  name: string;
  contracts: {
    accessControls?: string;
    token?: string;
    target?: string;
    core?: string;
    channelFactory?: string;
    channelBeacon?: string;
    channelApiPolicy?: string;
    channelApiSettlementRouter?: string;
  };
}

interface ChannelApiSettlementConfig {
  exportPrefix: string;
  chainId: number;
  usdc: string;
  weth9: string;
  uniswapV3SwapRouter: string;
  uniswapV3PoolFee: number;
  swapPath: string;
  swapPathHash: string;
  usdcDocsUrl: string;
  weth9DocsUrl: string;
  uniswapV3DocsUrl: string;
}

// Map Ignition deployment names to our expected contract names
const CONTRACT_MAPPING: Record<string, string> = {
  "ETSAccessControls#ETSAccessControlsProxy": "accessControls",
  "ETSToken#ETSTokenProxy": "token",
  "ETSTarget#ETSTargetProxy": "target",
  "ETSCore#ETSCoreProxy": "core",
  "ETSChannelFactory#ETSChannelFactory": "channelFactory",
  // Read by the upgrade tooling (upgrade-driver.ts, validate-upgrade-params.ts, verify-upgrade.ts).
  "ETSChannelFactory#ETSChannelBeacon": "channelBeacon",
  "ETSChannelFactory#ChannelApiPolicyPlugin": "channelApiPolicy",
  "ChannelApiPolicyPlugin#ChannelApiPolicyPlugin": "channelApiPolicy",
  "ChannelApiSettlementRouter#ChannelApiSettlementRouter": "channelApiSettlementRouter",
  "ChannelApiSettlementRouterLocal#ChannelApiSettlementRouter": "channelApiSettlementRouter",
};

// Network configurations with deployment-id support
// Format: { chainId, name (for folder lookup), environmentName (for export key) }
//
// Environment paradigm (post-Clanker migration):
// - local: Hardhat localhost (31337)
// - baseSepolia: Base Sepolia testnet (84532) - same addresses used for staging
// - staging: Base Sepolia (84532) - Clanker v4 staging/testing
// - production: Base Mainnet (8453)
//
// Note: Both baseSepolia and staging point to Base Sepolia (chain-84532) deployment
const NETWORKS = [
  { chainId: 31337, name: "localhost", environmentName: "local", deploymentId: undefined },
  { chainId: 84532, name: "baseSepolia", environmentName: "baseSepolia", deploymentId: undefined }, // Live Base Sepolia (chain-84532)
  { chainId: 84532, name: "baseSepolia-staging", environmentName: "staging", deploymentId: undefined }, // Staging uses Base Sepolia addresses
  { chainId: 84532, name: "forkBaseSepolia", environmentName: "forkBaseSepolia", deploymentId: "fork-baseSepolia" }, // Local Anvil fork — reads ignition/deployments/fork-baseSepolia/
  { chainId: 8453, name: "base-production", environmentName: "production", deploymentId: "production" },
];

const CHANNEL_API_SETTLEMENT_CONFIGS: ChannelApiSettlementConfig[] = [
  {
    exportPrefix: "BASE_MAINNET",
    chainId: 8453,
    usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    weth9: "0x4200000000000000000000000000000000000006",
    uniswapV3SwapRouter: "0x2626664c2603336E57B271c5C0b26F421741e481",
    uniswapV3PoolFee: 100,
    swapPath: "0x4200000000000000000000000000000000000006000064833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    swapPathHash: "0xe03836756e7c8e1d38aed3ec45a415d2a04775b6f7e54831bd7de62db5780900",
    usdcDocsUrl: "https://docs.base.org/base-account/improve-ux/sponsor-gas/erc20-paymasters",
    weth9DocsUrl: "https://docs.base.org/base-chain/network-information/base-contracts",
    uniswapV3DocsUrl: "https://docs.base.org/base-chain/network-information/ecosystem-contracts",
  },
  {
    exportPrefix: "BASE_SEPOLIA",
    chainId: 84532,
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    weth9: "0x4200000000000000000000000000000000000006",
    uniswapV3SwapRouter: "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4",
    uniswapV3PoolFee: 100,
    swapPath: "0x4200000000000000000000000000000000000006000064036cbd53842c5426634e7929541ec2318f3dcf7e",
    swapPathHash: "0x595cbb79d596217263b021b057827b37d111eb88d0182f714372669169fcd312",
    usdcDocsUrl: "https://docs.base.org/base-account/improve-ux/batch-transactions",
    weth9DocsUrl: "https://docs.base.org/base-chain/network-information/base-contracts",
    uniswapV3DocsUrl: "https://docs.base.org/base-chain/network-information/ecosystem-contracts",
  },
];

function renderChannelApiSettlementExports() {
  const configs = CHANNEL_API_SETTLEMENT_CONFIGS.map((config) => {
    const prefix = config.exportPrefix;

    return `// ${prefix.replaceAll("_", " ")} router-funded settlement constants for Channel API.
// - USDC source: ${config.usdcDocsUrl}
// - WETH9 source: ${config.weth9DocsUrl}
// - Uniswap v3 swapRouter source: ${config.uniswapV3DocsUrl}
export const ${prefix}_USDC = "${config.usdc}";
export const ${prefix}_WETH9 = "${config.weth9}";
export const ${prefix}_UNISWAP_V3_SWAP_ROUTER = "${config.uniswapV3SwapRouter}";

// Inferred from live QuoterV2 exact-output quotes on 2026-04-29. This is the single-hop
// USDC/WETH fee tier that v1 pins for router-funded top-ups on this chain.
export const ${prefix}_UNISWAP_V3_POOL_FEE = ${config.uniswapV3PoolFee};

// Uniswap v3 exactOutput paths are encoded in reverse order: tokenOut -> fee -> tokenIn.
export const ${prefix}_SWAP_PATH = "${config.swapPath}";
export const ${prefix}_SWAP_PATH_HASH = "${config.swapPathHash}";

export const ${prefix}_CHANNEL_API_SETTLEMENT_CONFIG: ChannelApiSettlementConfig = {
  chainId: ${config.chainId},
  usdc: ${prefix}_USDC,
  weth9: ${prefix}_WETH9,
  uniswapV3SwapRouter: ${prefix}_UNISWAP_V3_SWAP_ROUTER,
  uniswapV3PoolFee: ${prefix}_UNISWAP_V3_POOL_FEE,
  swapPath: ${prefix}_SWAP_PATH,
  swapPathHash: ${prefix}_SWAP_PATH_HASH,
};`;
  });

  return configs.join("\n\n");
}

async function generateExports() {
  console.log("🔧 Generating Ignition exports...");

  const deployments: Record<string, NetworkConfig> = {};

  // Process each network
  for (const network of NETWORKS) {
    // Build deployment folder paths - check both patterns
    // Pattern 1: chain-{chainId}-{deploymentId} (expected)
    // Pattern 2: {deploymentId} (what Ignition actually creates)
    const folderName = network.deploymentId
      ? `chain-${network.chainId}-${network.deploymentId}`
      : `chain-${network.chainId}`;

    const primaryPath = path.join(contractsDir, "ignition", "deployments", folderName, "deployed_addresses.json");
    const fallbackPath = network.deploymentId
      ? path.join(contractsDir, "ignition", "deployments", network.deploymentId, "deployed_addresses.json")
      : null;

    let deploymentPath = primaryPath;
    if (!fs.existsSync(deploymentPath) && fallbackPath && fs.existsSync(fallbackPath)) {
      deploymentPath = fallbackPath;
      console.log(`📁 Found deployment in ${network.deploymentId}/ folder (Ignition default naming)`);
    }

    if (!fs.existsSync(deploymentPath)) {
      console.log(
        `⚠️  No deployment found for ${network.name} (checked: ${folderName}${fallbackPath ? ` and ${network.deploymentId}` : ""})`,
      );
      continue;
    }

    const deployed: DeployedAddresses = JSON.parse(fs.readFileSync(deploymentPath, "utf-8"));

    const contracts: NetworkConfig["contracts"] = {};

    // Map deployed addresses to our contract names
    for (const [deploymentName, address] of Object.entries(deployed)) {
      const contractName = CONTRACT_MAPPING[deploymentName];
      if (contractName) {
        contracts[contractName as keyof typeof contracts] = address;
      }
    }

    // Use environmentName as the key for exports (local, staging, production)
    deployments[network.environmentName] = {
      chainId: network.chainId,
      name: network.environmentName,
      contracts,
    };

    console.log(`✅ Processed ${network.environmentName} (${folderName}): ${Object.keys(contracts).length} contracts`);
  }

  // Skip overwrite if no deployments were found (e.g., Docker build, CI, fresh clone).
  // The committed deployments.ts already contains the correct addresses.
  if (Object.keys(deployments).length === 0) {
    console.log("⏭️  No Ignition artifacts found — preserving existing deployments.ts");
    return;
  }

  // Generate TypeScript exports
  const outputPath = path.join(contractsDir, "src", "deployments.ts");
  const output = `// Auto-generated from Ignition deployments
// Generated at: ${new Date().toISOString()}
//
// Deployments are indexed by environment name (local, staging, production)
// - local: localhost (chainId 31337)
// - baseSepolia: Base Sepolia testnet (chainId 84532)
// - staging: Base Sepolia (chainId 84532) - Clanker v4 staging
// - production: Base Mainnet (chainId 8453)
// Note: baseSepolia is an alias for staging (both use chainId 84532)

export interface ContractAddresses {
  accessControls?: string;
  token?: string;
  target?: string;
  core?: string;
  channelFactory?: string;
  channelBeacon?: string;
  channelApiPolicy?: string;
  channelApiSettlementRouter?: string;
}

export interface NetworkDeployment {
  chainId: number;
  name: string;
  contracts: ContractAddresses;
}

export interface ChannelApiSettlementConfig {
  chainId: number;
  usdc: string;
  weth9: string;
  uniswapV3SwapRouter: string;
  uniswapV3PoolFee: number;
  swapPath: string;
  swapPathHash: string;
}

export const deployments: Record<string, NetworkDeployment> = ${JSON.stringify(deployments, null, 2)};

${renderChannelApiSettlementExports()}

export const channelApiSettlementConfigs: Record<number, ChannelApiSettlementConfig> = {
${CHANNEL_API_SETTLEMENT_CONFIGS.map((config) => `  ${config.chainId}: ${config.exportPrefix}_CHANNEL_API_SETTLEMENT_CONFIG,`).join("\n")}
};

/**
 * Resolve an environment name with the local-fork override.
 *
 * When \`ANVIL_TARGET=baseSepolia\` AND \`BLOCKCHAIN_MODE=anvil\` are both set in
 * the process environment AND a \`forkBaseSepolia\` deployment artifact exists,
 * callers that ask for the \`baseSepolia\` env transparently get the fresh local
 * fork addresses instead of the live Base Sepolia ones. Same for \`staging\`
 * (which is an alias).
 *
 * The \`BLOCKCHAIN_MODE=anvil\` second guard is critical: \`ANVIL_TARGET\` can leak
 * into the env via \`.env\` or shell history, but \`BLOCKCHAIN_MODE\` is only set by
 * stack-manager's anvil-class profiles (\`dev-full\`, \`dev-quick\`). Without it,
 * a developer who later runs \`testnet-local\` (live Base Sepolia) with
 * \`ANVIL_TARGET\` still in their env would silently get fork addresses pointed
 * at a non-existent local deployment.
 *
 * This keeps every consumer simple (CLI, channel-api,
 * subgraph manifest gen, etc.) — they keep asking for \`baseSepolia\` and get
 * the right addresses automatically based on whether they're running against
 * a local Anvil fork or live testnet.
 *
 * Production never sets \`ANVIL_TARGET\` or \`BLOCKCHAIN_MODE\`, so production
 * behavior is unchanged.
 */
function resolveEnvironmentName(environmentName: string): string {
  if (typeof process === "undefined" || !process.env) return environmentName;
  const anvilTarget = process.env.ANVIL_TARGET;
  const blockchainMode = process.env.BLOCKCHAIN_MODE;
  if (anvilTarget !== "baseSepolia") return environmentName;
  if (blockchainMode !== "anvil") return environmentName;
  if (environmentName !== "baseSepolia" && environmentName !== "staging") return environmentName;
  return deployments.forkBaseSepolia ? "forkBaseSepolia" : environmentName;
}

/**
 * Get deployment by environment name (local, staging, production, forkBaseSepolia).
 *
 * Respects ANVIL_TARGET=baseSepolia: \`baseSepolia\` and \`staging\` resolve to
 * \`forkBaseSepolia\` when present (local Anvil fork dev workflow).
 */
export function getDeployment(environmentName: string): NetworkDeployment | undefined {
  return deployments[resolveEnvironmentName(environmentName)];
}

/**
 * Get specific contract address by environment name and contract name.
 *
 * Respects ANVIL_TARGET=baseSepolia (see resolveEnvironmentName).
 */
export function getContractAddress(environmentName: string, contractName: keyof ContractAddresses): string | undefined {
  const deployment = deployments[resolveEnvironmentName(environmentName)];
  return deployment?.contracts[contractName];
}

/**
 * Get all contract addresses for an environment.
 *
 * Respects ANVIL_TARGET=baseSepolia (see resolveEnvironmentName).
 */
export function getContractAddresses(environmentName: string): ContractAddresses | undefined {
  return deployments[resolveEnvironmentName(environmentName)]?.contracts;
}

/**
 * Get chain-pinned Channel API settlement config for a Base chain ID.
 */
export function getChannelApiSettlementConfig(chainId: number): ChannelApiSettlementConfig | undefined {
  return channelApiSettlementConfigs[chainId];
}
`;

  fs.writeFileSync(outputPath, output);
  console.log(`📝 Written exports to ${outputPath}`);

  // Also update the package.json exports if needed
  const packageJsonPath = path.join(contractsDir, "package.json");
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8"));

  if (!packageJson.exports["./deployments"]) {
    packageJson.exports["./deployments"] = {
      types: "./dist/deployments.d.ts",
      import: "./dist/deployments.mjs",
      require: "./dist/deployments.js",
    };

    fs.writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
    console.log("📦 Updated package.json exports");
  }
}

generateExports().catch(console.error);
