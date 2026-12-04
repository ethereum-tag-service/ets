#!/usr/bin/env tsx
import hardhat from "hardhat";
import { type ClankerChain, getClankerAddresses } from "../../config/clanker.js";
import { NETWORKS, type NetworkName } from "../../config/networks.js";
import { getNetworkSettings } from "../../config/settings.js";
import { getOperationalAccounts } from "../../utils/accounts.js";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const DEFAULT_POLICY_VALID_UNTIL = 4102444800;
const LOCAL_FORK_NETWORKS = new Set(["forkBaseSepolia", "forkBase"]);

interface ChannelApiPolicySignerConfig {
  address: string;
  validUntil: number;
}

interface ChannelApiPolicySetupConfig {
  referenceChannelName: string;
  apiEnabled: boolean;
  enableSponsoredFundingMode: boolean;
  enableRouterFundingMode: boolean;
  enableAssertedAttribution: boolean;
  enableDelegatedAttribution: boolean;
  enableSelfAttribution: boolean;
  authorizedSigners: ChannelApiPolicySignerConfig[];
  routerSubmitterAddress: string;
  routerSubmitterValidUntil: number;
}

function normalizeChannelApiPolicySetup(rawConfig: any, defaultSignerAddress: string): ChannelApiPolicySetupConfig {
  const signerEntries = Array.isArray(rawConfig?.authorizedSigners) ? rawConfig.authorizedSigners : [];

  return {
    referenceChannelName: rawConfig?.referenceChannelName ?? "ETSChannel",
    apiEnabled: rawConfig?.apiEnabled ?? true,
    enableSponsoredFundingMode: rawConfig?.enableSponsoredFundingMode ?? true,
    enableRouterFundingMode: rawConfig?.enableRouterFundingMode ?? true,
    enableAssertedAttribution: rawConfig?.enableAssertedAttribution ?? false,
    enableDelegatedAttribution: rawConfig?.enableDelegatedAttribution ?? true,
    enableSelfAttribution: rawConfig?.enableSelfAttribution ?? true,
    authorizedSigners:
      signerEntries.length > 0
        ? signerEntries.map((signer: any) => ({
            address: signer.address ?? defaultSignerAddress,
            validUntil: signer.validUntil ?? DEFAULT_POLICY_VALID_UNTIL,
          }))
        : [{ address: defaultSignerAddress, validUntil: DEFAULT_POLICY_VALID_UNTIL }],
    routerSubmitterAddress: rawConfig?.routerSubmitterAddress ?? ZERO_ADDRESS,
    routerSubmitterValidUntil: rawConfig?.routerSubmitterValidUntil ?? DEFAULT_POLICY_VALID_UNTIL,
  };
}

function isLoopbackRpcUrl(rpcUrl: string): boolean {
  try {
    const parsed = new URL(rpcUrl);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function describeRpcUrl(rpcUrl: string): string {
  try {
    const parsed = new URL(rpcUrl);
    const maskedPath = parsed.pathname.includes("/v2/") ? "/v2/..." : parsed.pathname;
    return `${parsed.protocol}//${parsed.host}${maskedPath}`;
  } catch {
    return "<invalid RPC URL>";
  }
}

function isNetworkName(networkName: string): networkName is NetworkName {
  return networkName in NETWORKS;
}

function resolveNetworkRpcUrl(networkName: NetworkName): string {
  const rpcUrl = NETWORKS[networkName].rpcUrl;
  return typeof rpcUrl === "function" ? rpcUrl(process.env) : rpcUrl;
}

function assertLocalForkConfiguration(networkName: string) {
  if (process.env.BLOCKCHAIN_MODE === "anvil" && (networkName === "baseSepolia" || networkName === "base")) {
    throw new Error(
      `Refusing to run Path A Anvil configuration with live network profile "${networkName}". Use forkBaseSepolia or forkBase.`,
    );
  }

  if (!LOCAL_FORK_NETWORKS.has(networkName)) {
    return;
  }

  if (!isNetworkName(networkName)) {
    throw new Error(`Unknown Hardhat network "${networkName}"`);
  }

  const rpcUrl = resolveNetworkRpcUrl(networkName);
  if (!isLoopbackRpcUrl(rpcUrl)) {
    throw new Error(`Refusing to configure ${networkName}: expected a loopback RPC, got ${describeRpcUrl(rpcUrl)}`);
  }

  console.log(`Local fork guard: ${networkName} RPC ${rpcUrl}`);
}

/**
 * Script to configure ETS contracts after deployment
 * This handles all post-deployment setup like role assignments and contract linking
 *
 * Usage:
 *
 * 1. Fresh localhost deployment:
 *    HARDHAT_NETWORK=localhost npx hardhat run scripts/deployment/configure-ets.ts --network localhost
 *
 * 2. Live Base Sepolia:
 *    HARDHAT_NETWORK=baseSepolia npx hardhat run scripts/deployment/configure-ets.ts --network baseSepolia
 *
 * 3. Anvil fork of Base Sepolia:
 *    HARDHAT_NETWORK=forkBaseSepolia npx hardhat run scripts/deployment/configure-ets.ts --network forkBaseSepolia
 *
 * 4. Live Base Mainnet (staging):
 *    HARDHAT_NETWORK=base DEPLOYMENT_ID=staging npx hardhat run scripts/deployment/configure-ets.ts --network base
 *
 * 5. Anvil fork of Base Mainnet:
 *    HARDHAT_NETWORK=forkBase npx hardhat run scripts/deployment/configure-ets.ts --network forkBase
 *
 * Note: For Anvil forks, HARDHAT_NETWORK and --network must both use the fork network name.
 */
async function main() {
  console.log("\n📋 Configuring ETS Contracts...");
  console.log("====================================\n");

  // Get deployment addresses
  // Must be set via HARDHAT_NETWORK env var when running script
  const networkName = process.env.HARDHAT_NETWORK;
  if (!networkName) {
    throw new Error("HARDHAT_NETWORK environment variable must be set (e.g., HARDHAT_NETWORK=forkBaseSepolia)");
  }
  assertLocalForkConfiguration(networkName);

  const { viem } = await hardhat.network.connect(networkName);
  const walletClients = await viem.getWalletClients();
  const accounts = getOperationalAccounts(walletClients);

  // Optional DEPLOYMENT_ID for dual Base Mainnet deployments
  const deploymentId = process.env.DEPLOYMENT_ID;

  // Map network names to chain IDs
  const chainIdMap: Record<string, number> = {
    localhost: 31337,
    hardhat: 31337,
    base: 8453,
    baseSepolia: 84532,
    forkBaseSepolia: 84532, // Anvil fork of Base Sepolia
    forkBase: 8453, // Anvil fork of Base Mainnet
  };

  const chainId = chainIdMap[networkName] || 31337;

  // Map network names to their expected deployment folder names
  // Fork deployments use deploymentId (e.g., "fork-baseSepolia"), others use chain-{chainId}
  const forkFolderMap: Record<string, string> = {
    forkBaseSepolia: "fork-baseSepolia",
    forkBase: "fork-base",
  };

  // Build deployment folder paths. Fork networks must use their fresh fork deployment folder.
  const forkFolder = forkFolderMap[networkName];
  const folderName = deploymentId ? `chain-${chainId}-${deploymentId}` : `chain-${chainId}`;

  console.log(`Using network: ${networkName} (chainId: ${chainId})`);
  if (deploymentId) {
    console.log(`Deployment ID: ${deploymentId}`);
  }

  const fs = await import("node:fs");

  // Try multiple possible paths
  const possiblePaths = forkFolder
    ? [`./ignition/deployments/${forkFolder}/deployed_addresses.json`]
    : ([
        `./ignition/deployments/${folderName}/deployed_addresses.json`,
        deploymentId ? `./ignition/deployments/${deploymentId}/deployed_addresses.json` : null,
      ].filter(Boolean) as string[]);

  let deploymentPath: string | null = null;
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      deploymentPath = p;
      console.log(`📁 Found deployment at: ${p}`);
      break;
    }
  }

  if (!deploymentPath) {
    console.error(`❌ No deployment found. Checked: ${possiblePaths.join(", ")}`);
    if (forkFolder) {
      console.error("Fork configuration refuses to fall back to live deployment artifacts.");
    }
    console.error("Run deployment first.");
    process.exit(1);
  }

  const deployed = JSON.parse(fs.readFileSync(deploymentPath, "utf-8"));
  const parameterPathCandidates = [
    `./ignition/parameters/${networkName}.json`,
    networkName === "forkBaseSepolia" ? "./ignition/parameters/baseSepolia.json" : null,
    networkName === "forkBase" ? "./ignition/parameters/base.json" : null,
  ].filter(Boolean) as string[];

  let parameterPath: string | null = null;
  for (const p of parameterPathCandidates) {
    if (fs.existsSync(p)) {
      parameterPath = p;
      console.log(`🧾 Found parameters at: ${p}`);
      break;
    }
  }

  const deploymentParameters = parameterPath ? JSON.parse(fs.readFileSync(parameterPath, "utf-8")) : {};
  const channelApiPolicySetup = normalizeChannelApiPolicySetup(
    deploymentParameters.ChannelApiPolicySetup,
    accounts.ETSPlatform.account.address,
  );
  const channelApiPolicyAddress =
    deployed["ETSChannelFactory#ChannelApiPolicyPlugin"] ??
    deployed["ChannelApiPolicyPlugin#ChannelApiPolicyPlugin"] ??
    ZERO_ADDRESS;
  const deployedSettlementRouterAddress =
    deployed["ChannelApiSettlementRouter#ChannelApiSettlementRouter"] ??
    deployed["ChannelApiSettlementRouterLocal#ChannelApiSettlementRouter"] ??
    ZERO_ADDRESS;
  const configuredRouterSubmitterAddress =
    channelApiPolicySetup.routerSubmitterAddress !== ZERO_ADDRESS
      ? channelApiPolicySetup.routerSubmitterAddress
      : deployedSettlementRouterAddress;
  if (
    channelApiPolicySetup.routerSubmitterAddress === ZERO_ADDRESS &&
    configuredRouterSubmitterAddress !== ZERO_ADDRESS
  ) {
    console.log(`🔎 Auto-detected settlement router for allowlisting: ${configuredRouterSubmitterAddress}`);
  }

  // Check wallet balances before configuration
  const viemPublicClient = await viem.getPublicClient();
  const { parseEther } = await import("viem");
  const MIN_BALANCE = parseEther("0.005"); // Minimum 0.005 ETH for gas

  console.log("\n💰 Checking wallet balances...");
  const accountEntries = [
    { position: 0, name: "ETSAdmin", client: accounts.ETSAdmin },
    { position: 1, name: "ETSPlatform", client: accounts.ETSPlatform },
  ];
  const insufficientFunds = [];

  for (const entry of accountEntries) {
    const balance = await viemPublicClient.getBalance({
      address: entry.client.account.address,
    });

    console.log(`  Position ${entry.position} (${entry.name}): balance checked`);

    if (balance < MIN_BALANCE) {
      insufficientFunds.push({
        position: entry.position,
        name: entry.name,
        address: entry.client.account.address,
      });
    }
  }

  if (insufficientFunds.length > 0) {
    console.log("\n⚠️  WARNING: The following accounts have insufficient ETH for gas:");
    for (const account of insufficientFunds) {
      console.log(`  - Position ${account.position} (${account.name}): insufficient balance`);
    }
    console.log("\n💡 Suggestion: Run the distribution script to fund all accounts:");
    console.log("   npx tsx scripts/deployment/distribute-funds.ts");
    console.log("\n❓ Do you want to continue anyway? The configuration may fail due to insufficient gas.");
    console.log("   Press Ctrl+C to cancel and fund accounts first, or wait 5 seconds to continue...\n");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  } else {
    console.log("✅ All accounts have sufficient ETH for gas\n");
  }

  // Get contract instances - support both normal and Fork module naming
  const accessControls = await viem.getContractAt(
    "ETSAccessControls",
    deployed["ETSAccessControls#ETSAccessControlsProxy"],
  );
  const token = await viem.getContractAt(
    "ETSToken",
    deployed["ETSToken#ETSTokenProxy"] || deployed["ETSTokenFork#ETSTokenProxy"],
  );
  const etsCore = await viem.getContractAt(
    "ETS",
    deployed["ETSCore#ETSCoreProxy"] || deployed["ETSCoreFork#ETSCoreProxy"],
  );
  const channelFactory = await viem.getContractAt(
    "ETSChannelFactory",
    deployed["ETSChannelFactory#ETSChannelFactory"] || deployed["ETSChannelFactoryFork#ETSChannelFactory"],
  );
  const etsTarget = await viem.getContractAt("ETSTarget", deployed["ETSTarget#ETSTargetProxy"]);
  const channelApiPolicy =
    channelApiPolicyAddress !== ZERO_ADDRESS
      ? await viem.getContractAt("ChannelApiPolicyPlugin", channelApiPolicyAddress)
      : null;

  console.log("Setting up roles...");

  // Get role hashes
  const CHANNEL_FACTORY_ROLE = await accessControls.read.CHANNEL_FACTORY_ROLE();
  const CHANNEL_ADMIN_ROLE = await accessControls.read.CHANNEL_ADMIN_ROLE();
  const CHANNEL_ROLE = await accessControls.read.CHANNEL_ROLE();
  const SMART_CONTRACT_ROLE = await accessControls.read.SMART_CONTRACT_ROLE();
  const DEFAULT_ADMIN_ROLE = await accessControls.read.DEFAULT_ADMIN_ROLE();

  // First, check who is the admin - it should be the deployer (ETSAdmin)
  const hasDefaultAdmin = await accessControls.read.hasRole([DEFAULT_ADMIN_ROLE, accounts.ETSAdmin.account.address]);
  const adminAccount = hasDefaultAdmin ? accounts.ETSAdmin.account : accounts.ETSPlatform.account;
  console.log("Using admin role");

  // Grant DEFAULT_ADMIN_ROLE to ETSPlatform if ETSAdmin has it
  const publicClient = await viem.getPublicClient();

  if (hasDefaultAdmin) {
    const grantAdminTx = await accessControls.write.grantRole(
      [DEFAULT_ADMIN_ROLE, accounts.ETSPlatform.account.address],
      {
        account: accounts.ETSAdmin.account,
      },
    );
    await publicClient.waitForTransactionReceipt({ hash: grantAdminTx });
    console.log("✅ Granted DEFAULT_ADMIN_ROLE to ETSPlatform");
  }

  // Set role admins - must use an account with DEFAULT_ADMIN_ROLE
  // Use adminAccount which we determined has DEFAULT_ADMIN_ROLE.
  // CHANNEL_FACTORY_ROLE keeps DEFAULT_ADMIN_ROLE as its admin: a bare
  // CHANNEL_ADMIN_ROLE holder must never be able to grant itself the factory
  // role and register a gate-passing channel (target-data spec §5.4).

  const setRoleAdminTx = await accessControls.write.setRoleAdmin([CHANNEL_ROLE, CHANNEL_FACTORY_ROLE], {
    account: adminAccount,
  });
  await publicClient.waitForTransactionReceipt({ hash: setRoleAdminTx });
  console.log("✅ Set CHANNEL_FACTORY_ROLE as admin of CHANNEL_ROLE");

  // Grant roles
  // IMPORTANT: On real networks, we must wait for each transaction to be mined
  // before using the granted role in subsequent transactions
  console.log("\nGranting roles...");

  // Grant CHANNEL_ADMIN_ROLE (channel pause/lock operations)
  // For granting roles, we can use DEFAULT_ADMIN_ROLE holder
  const grantRoleTx1 = await accessControls.write.grantRole([CHANNEL_ADMIN_ROLE, accounts.ETSAdmin.account.address], {
    account: adminAccount,
  });
  await publicClient.waitForTransactionReceipt({ hash: grantRoleTx1 });
  console.log("✅ Granted CHANNEL_ADMIN_ROLE to ETSAdmin");

  const grantRoleTx2 = await accessControls.write.grantRole(
    [CHANNEL_ADMIN_ROLE, accounts.ETSPlatform.account.address],
    {
      account: adminAccount,
    },
  );
  await publicClient.waitForTransactionReceipt({ hash: grantRoleTx2 });
  console.log("✅ Granted CHANNEL_ADMIN_ROLE to ETSPlatform");

  // Grant SMART_CONTRACT_ROLE
  const grantRoleTx5 = await accessControls.write.grantRole([SMART_CONTRACT_ROLE, accounts.ETSAdmin.account.address], {
    account: adminAccount,
  });
  await publicClient.waitForTransactionReceipt({ hash: grantRoleTx5 });
  console.log("✅ Granted SMART_CONTRACT_ROLE to ETSAdmin");

  // Grant CHANNEL_FACTORY_ROLE to the factory
  // This requires DEFAULT_ADMIN_ROLE, the admin of CHANNEL_FACTORY_ROLE
  const grantRoleTx6 = await accessControls.write.grantRole([CHANNEL_FACTORY_ROLE, channelFactory.address], {
    account: adminAccount,
  });
  await publicClient.waitForTransactionReceipt({ hash: grantRoleTx6 });
  console.log("✅ Granted CHANNEL_FACTORY_ROLE to ChannelFactory");

  // Guard (target-data spec §5.4): only DEFAULT_ADMIN_ROLE may administer the
  // factory role or itself, else a CHANNEL_ADMIN key could escalate to a
  // gate-passing channel.
  const factoryRoleAdmin = await accessControls.read.getRoleAdmin([CHANNEL_FACTORY_ROLE]);
  const defaultAdminRoleAdmin = await accessControls.read.getRoleAdmin([DEFAULT_ADMIN_ROLE]);
  if (factoryRoleAdmin !== DEFAULT_ADMIN_ROLE || defaultAdminRoleAdmin !== DEFAULT_ADMIN_ROLE) {
    throw new Error(
      `Role admin check failed: CHANNEL_FACTORY_ROLE admin=${factoryRoleAdmin}, DEFAULT_ADMIN_ROLE admin=${defaultAdminRoleAdmin}; both must be DEFAULT_ADMIN_ROLE (${DEFAULT_ADMIN_ROLE})`,
    );
  }
  console.log("✅ Verified DEFAULT_ADMIN_ROLE administers CHANNEL_FACTORY_ROLE and DEFAULT_ADMIN_ROLE");

  // Link contracts
  console.log("\nLinking contracts...");

  // Set ETS Core on Token
  const setCoreTx = await token.write.setETSCore([etsCore.address], {
    account: accounts.ETSPlatform.account,
  });
  await publicClient.waitForTransactionReceipt({ hash: setCoreTx });
  console.log("✅ Set ETS Core on Token contract");

  // Set ETS Core on Target so only core can publish target-data observations (spec §5.1)
  const setTargetCoreTx = await etsTarget.write.setETSCore([etsCore.address], {
    account: accounts.ETSPlatform.account,
  });
  await publicClient.waitForTransactionReceipt({ hash: setTargetCoreTx });
  console.log("✅ Set ETS Core on Target contract");

  // ============================================
  // Emit release addresses for subgraph sync
  // ============================================
  console.log("\nEmitting release addresses for subgraph sync...");

  const clankerChain: ClankerChain = chainId === 8453 ? "base" : "baseSepolia";
  const { pairedToken: WETH_ADDRESS } = getClankerAddresses(clankerChain);

  const emitTx = await accessControls.write.emitReleaseAddresses(
    [etsCore.address, token.address, etsTarget.address, WETH_ADDRESS],
    { account: adminAccount },
  );
  await publicClient.waitForTransactionReceipt({ hash: emitTx });
  console.log("✅ Release addresses emitted for subgraph sync");

  // ============================================
  // Configure tagging fees
  // ============================================
  console.log("\nConfiguring tagging fees...");
  const settings = getNetworkSettings(chainId);
  const expectedFee = parseEther(settings.TAGGING_FEE);
  const currentFee = await etsCore.read.taggingFee();

  if (currentFee !== expectedFee) {
    console.log("  Current fee differs from expected; updating...");
    const setFeeTx = await etsCore.write.setTaggingFee([expectedFee], { account: adminAccount });
    await publicClient.waitForTransactionReceipt({ hash: setFeeTx });
    console.log(`✅ Updated tagging fee to ${settings.TAGGING_FEE} ETH`);
  } else {
    console.log(`✅ Tagging fee already correct: ${settings.TAGGING_FEE} ETH`);
  }

  const expectedTargetDataFee = parseEther(settings.TARGET_DATA_FEE);
  const currentTargetDataFee = await etsCore.read.targetDataFee();

  if (currentTargetDataFee !== expectedTargetDataFee) {
    console.log("  Current target-data fee differs from expected; updating...");
    const setTargetDataFeeTx = await etsCore.write.setTargetDataFee([expectedTargetDataFee], {
      account: adminAccount,
    });
    await publicClient.waitForTransactionReceipt({ hash: setTargetDataFeeTx });
    console.log(`✅ Updated target-data fee to ${settings.TARGET_DATA_FEE} ETH`);
  } else {
    console.log(`✅ Target-data fee already correct: ${settings.TARGET_DATA_FEE} ETH`);
  }

  // ============================================
  // Configure Clanker integration
  // ============================================
  console.log("\nConfiguring Clanker integration...");

  const clankerAddresses = getClankerAddresses(clankerChain);

  // Check if Clanker is already configured
  const currentFactory = await token.read.clankerFactory();
  if (currentFactory !== "0x0000000000000000000000000000000000000000") {
    console.log(`✅ Clanker already configured (factory: ${currentFactory})`);
  } else {
    // Set ClankerConfig
    const setClankerTx = await token.write.setClankerConfig(
      [
        {
          factory: clankerAddresses.factory,
          hook: clankerAddresses.hook,
          pairedToken: clankerAddresses.pairedToken,
          locker: clankerAddresses.locker,
          mevModule: clankerAddresses.mevModule,
        },
      ],
      { account: adminAccount },
    );
    await publicClient.waitForTransactionReceipt({ hash: setClankerTx });
    console.log("✅ ClankerConfig set");
    console.log(`   Factory: ${clankerAddresses.factory}`);
    console.log(`   Hook: ${clankerAddresses.hook}`);
    console.log(`   PairedToken: ${clankerAddresses.pairedToken}`);
    console.log(`   Locker: ${clankerAddresses.locker}`);
    console.log(`   MevModule: ${clankerAddresses.mevModule}`);
  }

  // Configure DevBuy extension (set or clear)
  console.log("\nConfiguring Clanker DevBuy extension...");
  const desiredDevBuy = clankerAddresses.devBuyExtension ?? ZERO_ADDRESS;
  const currentDevBuy = await token.read.getClankerDevBuyExtension();

  if (currentDevBuy.toLowerCase() === desiredDevBuy.toLowerCase()) {
    console.log(`✅ DevBuy extension already set: ${currentDevBuy}`);
  } else {
    const setDevBuyTx = await token.write.setClankerDevBuyExtension([desiredDevBuy], {
      account: adminAccount,
    });
    await publicClient.waitForTransactionReceipt({ hash: setDevBuyTx });
    if (desiredDevBuy === ZERO_ADDRESS) {
      console.log("✅ DevBuy extension cleared");
    } else {
      console.log(`✅ DevBuy extension set: ${desiredDevBuy}`);
    }
  }

  // Set reward slots (creator 20%, minter 20%, channel 20%, protocol 40%)
  const REWARD_ROLE_CREATOR = await token.read.REWARD_ROLE_CREATOR();
  const REWARD_ROLE_MINTER = await token.read.REWARD_ROLE_MINTER();
  const REWARD_ROLE_CHANNEL = await token.read.REWARD_ROLE_CHANNEL();
  const REWARD_ROLE_PROTOCOL = await token.read.REWARD_ROLE_PROTOCOL();

  const rewardSlots = [
    { role: REWARD_ROLE_CREATOR, bps: 2000 },
    { role: REWARD_ROLE_MINTER, bps: 2000 },
    { role: REWARD_ROLE_CHANNEL, bps: 2000 },
    { role: REWARD_ROLE_PROTOCOL, bps: 4000 },
  ];

  const currentRewardSlots = await token.read.getRewardSlots();
  const slotsMatch =
    currentRewardSlots.length === rewardSlots.length &&
    currentRewardSlots.every(
      (current: { role: string; bps: number | bigint }, index: number) =>
        current.role.toLowerCase() === rewardSlots[index].role.toLowerCase() &&
        BigInt(current.bps) === BigInt(rewardSlots[index].bps),
    );

  if (slotsMatch) {
    console.log("✅ Reward slots already configured (creator 20%, minter 20%, channel 20%, protocol 40%)");
  } else {
    const setRewardsTx = await token.write.setRewardSlots([rewardSlots], { account: adminAccount });
    await publicClient.waitForTransactionReceipt({ hash: setRewardsTx });
    console.log("✅ Reward slots set (creator 20%, minter 20%, channel 20%, protocol 40%)");
  }

  async function configureReferenceChannelPolicy(referenceChannelAddress: string) {
    if (channelApiPolicy === null) {
      const isLocalNetwork = networkName === "localhost" || networkName === "hardhat";
      if (!isLocalNetwork) {
        throw new Error("ChannelApiPolicyPlugin missing from deployment output — cannot configure Channel API v1");
      }
      console.log(
        "\n⚠️  ChannelApiPolicyPlugin not found in deployed addresses; skipping ETS Reference Channel policy setup (localhost only)",
      );
      return;
    }

    console.log(
      `\nConfiguring ETS Reference Channel policy (channel key: ${channelApiPolicySetup.referenceChannelName})...`,
    );

    const referenceChannel = await viem.getContractAt("ETSChannel", referenceChannelAddress);
    const currentPolicy = await referenceChannel.read.channelApiPolicy();

    if (currentPolicy.toLowerCase() !== channelApiPolicy.address.toLowerCase()) {
      const setPolicyTx = await referenceChannel.write.setChannelApiPolicy([channelApiPolicy.address], {
        account: accounts.ETSPlatform.account,
      });
      await publicClient.waitForTransactionReceipt({ hash: setPolicyTx });
      console.log("✅ Wired ChannelApiPolicyPlugin into the ETS Reference Channel");
    } else {
      console.log("✅ ETS Reference Channel already points to ChannelApiPolicyPlugin");
    }

    if (!(await channelApiPolicy.read.isInstalled([referenceChannelAddress]))) {
      const installTx = await channelApiPolicy.write.install([referenceChannelAddress], {
        account: accounts.ETSPlatform.account,
      });
      await publicClient.waitForTransactionReceipt({ hash: installTx });
      console.log("✅ Installed policy state for the ETS Reference Channel");
    } else {
      console.log("✅ Policy state already installed for the ETS Reference Channel");
    }

    if ((await channelApiPolicy.read.apiEnabled([referenceChannelAddress])) !== channelApiPolicySetup.apiEnabled) {
      const apiEnabledTx = await channelApiPolicy.write.setApiEnabled(
        [referenceChannelAddress, channelApiPolicySetup.apiEnabled],
        { account: accounts.ETSPlatform.account },
      );
      await publicClient.waitForTransactionReceipt({ hash: apiEnabledTx });
      console.log(`✅ Set apiEnabled=${channelApiPolicySetup.apiEnabled} on the ETS Reference Channel`);
    } else {
      console.log(`✅ ETS Reference Channel already has apiEnabled=${channelApiPolicySetup.apiEnabled}`);
    }

    const fundingModeConfigs = [
      { mode: 2, enabled: channelApiPolicySetup.enableSponsoredFundingMode, label: "SPONSORED" },
      { mode: 1, enabled: channelApiPolicySetup.enableRouterFundingMode, label: "ROUTER" },
    ];

    for (const fundingMode of fundingModeConfigs) {
      const currentEnabled = await channelApiPolicy.read.isFundingModeEnabled([
        referenceChannelAddress,
        fundingMode.mode,
      ]);
      if (currentEnabled === fundingMode.enabled) {
        console.log(`✅ ETS Reference Channel already has ${fundingMode.label} funding=${fundingMode.enabled}`);
        continue;
      }

      const tx = await channelApiPolicy.write.setFundingMode(
        [referenceChannelAddress, fundingMode.mode, fundingMode.enabled],
        {
          account: accounts.ETSPlatform.account,
        },
      );
      await publicClient.waitForTransactionReceipt({ hash: tx });
      console.log(`✅ Set ${fundingMode.label} funding=${fundingMode.enabled} on the ETS Reference Channel`);
    }

    const attributionModeConfigs = [
      { mode: 0, enabled: channelApiPolicySetup.enableAssertedAttribution, label: "ASSERTED" },
      { mode: 1, enabled: channelApiPolicySetup.enableDelegatedAttribution, label: "DELEGATED" },
      { mode: 2, enabled: channelApiPolicySetup.enableSelfAttribution, label: "SELF" },
    ];

    for (const attributionMode of attributionModeConfigs) {
      const currentEnabled = await channelApiPolicy.read.isAttributionModeAccepted([
        referenceChannelAddress,
        attributionMode.mode,
      ]);
      if (currentEnabled === attributionMode.enabled) {
        console.log(
          `✅ ETS Reference Channel already has ${attributionMode.label} attribution=${attributionMode.enabled}`,
        );
        continue;
      }

      const tx = await channelApiPolicy.write.setAttributionMode(
        [referenceChannelAddress, attributionMode.mode, attributionMode.enabled],
        { account: accounts.ETSPlatform.account },
      );
      await publicClient.waitForTransactionReceipt({ hash: tx });
      console.log(
        `✅ Set ${attributionMode.label} attribution=${attributionMode.enabled} on the ETS Reference Channel`,
      );
    }

    for (const signer of channelApiPolicySetup.authorizedSigners) {
      if (!signer.address || signer.address === ZERO_ADDRESS) continue;

      const currentValidUntil = await channelApiPolicy.read.signerValidUntil([referenceChannelAddress, signer.address]);
      const currentlyAuthorized = await channelApiPolicy.read.isAuthorizedSigner([
        referenceChannelAddress,
        signer.address,
      ]);
      if (currentlyAuthorized && currentValidUntil === BigInt(signer.validUntil)) {
        console.log(`✅ Authorized signer already configured: ${signer.address}`);
        continue;
      }

      const tx = await channelApiPolicy.write.addSigner([referenceChannelAddress, signer.address, signer.validUntil], {
        account: accounts.ETSPlatform.account,
      });
      await publicClient.waitForTransactionReceipt({ hash: tx });
      console.log(`✅ Added authorized signer for ETS Reference Channel: ${signer.address}`);
    }

    if (configuredRouterSubmitterAddress === ZERO_ADDRESS) {
      console.log("ℹ️  No router submitter address configured yet; skipping ETS Reference Channel router pre-config");
      return;
    }

    const currentRouterValidUntil = await channelApiPolicy.read.routerSubmitterValidUntil([
      referenceChannelAddress,
      configuredRouterSubmitterAddress,
    ]);
    const currentRouterAuthorized = await channelApiPolicy.read.isRouterSubmitter([
      referenceChannelAddress,
      configuredRouterSubmitterAddress,
    ]);

    if (
      currentRouterAuthorized &&
      currentRouterValidUntil === BigInt(channelApiPolicySetup.routerSubmitterValidUntil)
    ) {
      console.log(`✅ Router submitter already configured: ${configuredRouterSubmitterAddress}`);
      return;
    }

    const routerTx = await channelApiPolicy.write.addRouterSubmitter(
      [referenceChannelAddress, configuredRouterSubmitterAddress, channelApiPolicySetup.routerSubmitterValidUntil],
      { account: accounts.ETSPlatform.account },
    );
    await publicClient.waitForTransactionReceipt({ hash: routerTx });
    console.log(`✅ Added router submitter for ETS Reference Channel: ${configuredRouterSubmitterAddress}`);
  }

  console.log(`\nCreating ETS Reference Channel (channel key: ${channelApiPolicySetup.referenceChannelName})...`);

  let referenceChannelAddress = ZERO_ADDRESS;

  const existingChannel = await accessControls.read.getChannelAddressFromName([
    channelApiPolicySetup.referenceChannelName,
  ]);

  if (existingChannel && existingChannel !== ZERO_ADDRESS) {
    referenceChannelAddress = existingChannel;
    console.log("✅ ETS Reference Channel already exists");
  } else {
    try {
      const tx = await channelFactory.write.addChannel([channelApiPolicySetup.referenceChannelName], {
        account: accounts.ETSPlatform.account,
      });

      await publicClient.waitForTransactionReceipt({ hash: tx });
      referenceChannelAddress = await accessControls.read.getChannelAddressFromName([
        channelApiPolicySetup.referenceChannelName,
      ]);
      console.log("✅ Created ETS Reference Channel");
    } catch (error: any) {
      // Only swallow legitimately idempotent typed errors. Everything else propagates.
      const errorName = error?.cause?.data?.errorName ?? error?.cause?.errorName ?? error?.errorName;
      const detail = error.shortMessage || error.message || String(error);
      const matchedByName = errorName === "ChannelNameExists" || errorName === "SenderOwnsChannel";
      const matchedByRegex = !matchedByName && /\bChannelNameExists\b|\bSenderOwnsChannel\b/.test(detail);
      const isIdempotent = matchedByName || matchedByRegex;

      if (!isIdempotent) {
        throw error;
      }

      if (matchedByRegex) {
        // viem dropped the structured errorName; flag it so a viem regression doesn't go unnoticed.
        console.warn(`⚠️  Idempotent revert detected via name-fragment regex (errorName missing). Detail: ${detail}`);
      }
      console.log(`✅ ETS Reference Channel creation skipped (${errorName ?? "idempotent revert"}); resolving address`);
      referenceChannelAddress = await accessControls.read.getChannelAddressFromName([
        channelApiPolicySetup.referenceChannelName,
      ]);
      if (referenceChannelAddress === ZERO_ADDRESS) {
        // SenderOwnsChannel without a registered ETS Reference Channel means we can't resolve it; fail visibly.
        throw new Error(
          `ETS Reference Channel name unresolved after idempotent revert (${errorName ?? "unknown"}). Investigate channel ownership before retrying.`,
        );
      }
    }
  }

  if (referenceChannelAddress !== ZERO_ADDRESS) {
    await configureReferenceChannelPolicy(referenceChannelAddress);
  }

  console.log("\n✅ Configuration complete!");
  console.log("\nContract addresses recorded.");

  // Show the ETS Reference Channel address. A failure here means the access-controls deployment
  // is broken — we already printed "Configuration complete" above, so failing loudly here is
  // the only signal the operator gets.
  const etsChannelAddress = await accessControls.read.getChannelAddressFromName([
    channelApiPolicySetup.referenceChannelName,
  ]);
  if (etsChannelAddress && etsChannelAddress !== ZERO_ADDRESS) {
    console.log("  ETS Reference Channel recorded.");
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
