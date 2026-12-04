import { network } from "hardhat";
import { parseEther } from "viem";
import { getNetworkSettings } from "../../config/settings.js";
import ChannelApiSettlementRouterLocalModule from "../../ignition/modules/ChannelApiSettlementRouterLocal.js";
import { getChannelApiSettlementConfig } from "../../src/deployments.js";
import { type ETSTestAccounts, getTestAccounts } from "../../utils/accounts.js";

export interface IgnitionContracts {
  WETH: any;
  MockUSDCWithAuthorization: any;
  MockSwapRouter02: any;
  ETSAccessControls: any;
  ETSToken: any;
  ETSTarget: any;
  ETS: any;
  ETSChannelFactory: any;
  ETSChannelImplementation: any;
  ChannelApiPolicyPlugin: any;
  ChannelApiSettlementRouter: any;
  ETSChannel: any;
  secondChannel: any;
  ChannelCaller: any;
  TaggerGatePlugin: any;
  ChannelFeePlugin: any;
  ETSPluginDefaults: any;
}

export interface IgnitionAccounts extends ETSTestAccounts {}

export interface IgnitionSetupResult {
  accounts: IgnitionAccounts;
  contracts: IgnitionContracts;
  initSettings: ReturnType<typeof getNetworkSettings>;
  publicClient: any;
  viem: any;
  /** Ignition helper bound to the same network connection as `viem`. */
  ignition: any;
}

/**
 * Load the complete ETS Ignition fixture with proper network context handling
 *
 * IMPORTANT: This function handles network.connect() internally to avoid
 * multiple network instances which cause "no bytecode" issues in tests.
 *
 * The fixture deploys the complete ETS system including:
 * - All core contracts (ETS, ETSTarget, ETSToken, ETSAccessControls)
 * - Channel factory and test channels
 * - Post-deployment configuration (roles, linking)
 * - Returns publicClient for event testing
 */
export async function loadIgnitionFixture(): Promise<IgnitionSetupResult> {
  // Single network.connect() call - critical for proper test execution
  const ctx = await network.connect();
  const { networkHelpers, ignition, viem } = ctx;

  // Create fixture function that uses the same context
  async function fixture() {
    // Get wallet clients for account setup
    const walletClients = await viem.getWalletClients();
    const accounts = getTestAccounts(walletClients);

    // Get public client for the tests
    const publicClient = await viem.getPublicClient();
    const localSettlementConfig = getChannelApiSettlementConfig(84532);
    if (!localSettlementConfig) {
      throw new Error("Missing local Channel API settlement config");
    }

    // Deploy complete ETS system with ChannelFactory (includes everything)
    const {
      settlementRouter,
      mockUsdc,
      mockSwapRouter02,
      weth,
      channelFactory,
      channelImplementation,
      channelApiPolicyPlugin,
      etsCore,
      token,
      target,
      accessControls,
      taggerGatePlugin,
      channelFeePlugin,
      pluginDefaults,
    } = (await ignition.deploy(ChannelApiSettlementRouterLocalModule, {
      parameters: {
        ETSAccessControls: {
          platformAddress: accounts.ETSPlatform.account.address,
        },
        ETSChannelFactory: {
          platformAddress: accounts.ETSPlatform.account.address,
        },
        ETSCore: {
          taggingFee: parseEther("0.1"),
          // Distinct from taggingFee so fee assertions can tell the components apart.
          targetDataFee: parseEther("0.01"),
        },
        ChannelApiSettlementRouterLocal: {
          owner: accounts.ETSPlatform.account.address,
          swapPathHash: localSettlementConfig.swapPathHash,
        },
      },
    })) as any;

    // Get contract instances for post-deployment setup
    const accessControlsContract = await viem.getContractAt("ETSAccessControls", accessControls.address);
    const targetContract = await viem.getContractAt("ETSTarget", target.address);
    const tokenContract = await viem.getContractAt("ETSToken", token.address);
    const etsCoreContract = await viem.getContractAt("ETS", etsCore.address);
    const channelFactoryContract = await viem.getContractAt("ETSChannelFactory", channelFactory.address);

    // ============ POST-DEPLOYMENT CONFIGURATION ============

    // Set role admins
    await accessControlsContract.write.setRoleAdmin(
      [await accessControlsContract.read.CHANNEL_ROLE(), await accessControlsContract.read.CHANNEL_FACTORY_ROLE()],
      { account: accounts.ETSPlatform.account },
    );

    // Grant roles
    const channelFactoryRole = await accessControlsContract.read.CHANNEL_FACTORY_ROLE();
    const smartContractRole = await accessControlsContract.read.SMART_CONTRACT_ROLE();

    // Grant ETSPlatform the CHANNEL_ADMIN_ROLE
    const channelAdminRole = await accessControlsContract.read.CHANNEL_ADMIN_ROLE();
    await accessControlsContract.write.grantRole([channelAdminRole, accounts.ETSPlatform.account.address], {
      account: accounts.ETSPlatform.account,
    });

    // Grant SMART_CONTRACT_ROLE
    await accessControlsContract.write.grantRole([smartContractRole, accounts.ETSAdmin.account.address], {
      account: accounts.ETSPlatform.account,
    });

    // Grant CHANNEL_FACTORY_ROLE to the factory
    await accessControlsContract.write.grantRole([channelFactoryRole, channelFactory.address], {
      account: accounts.ETSPlatform.account,
    });

    // Set ETS Core on Token
    await tokenContract.write.setETSCore([etsCore.address], { account: accounts.ETSPlatform.account });

    // Set ETS Core on Target so only core can publish target-data observations (spec §5.1)
    await targetContract.write.setETSCore([etsCore.address], { account: accounts.ETSPlatform.account });

    // Deploy and register the raw channel-caller mock so tests can reach ETS
    // Core's channel-gated entry points directly (spec §5.4 gate admits only
    // registered, unpaused channel contracts).
    const channelCallerMock = await viem.deployContract("ChannelCallerMock", []);
    await accessControlsContract.write.grantRole(
      [await accessControlsContract.read.CHANNEL_FACTORY_ROLE(), accounts.ETSPlatform.account.address],
      { account: accounts.ETSPlatform.account },
    );
    // The mock is its own owner so no test account trips the factory's
    // one-channel-per-owner rule.
    await accessControlsContract.write.registerChannel(
      [channelCallerMock.address, "ChannelCallerMock", channelCallerMock.address, accounts.ETSPlatform.account.address],
      { account: accounts.ETSPlatform.account },
    );

    // Create test channels
    await channelFactoryContract.write.addChannel(["ETSChannel"], { account: accounts.ETSPlatform.account });
    await channelFactoryContract.write.addChannel(["SecondTestChannel"], { account: accounts.ETSPlatform.account });

    // Get channel addresses
    const firstChannelAddress = (await accessControlsContract.read.getChannelAddressFromName([
      "ETSChannel",
    ])) as `0x${string}`;
    const secondChannelAddress = (await accessControlsContract.read.getChannelAddressFromName([
      "SecondTestChannel",
    ])) as `0x${string}`;

    // Create channel contract instances
    const etsChannel = await viem.getContractAt("ETSChannel", firstChannelAddress, {
      client: { wallet: accounts.User2 },
    });
    const secondChannel = await viem.getContractAt("ETSChannel", secondChannelAddress, {
      client: { wallet: accounts.User3 },
    });

    // Get plugin contract instances
    const taggerGatePluginContract = await viem.getContractAt("TaggerGatePlugin", taggerGatePlugin.address);
    const channelFeePluginContract = await viem.getContractAt("ChannelFeePlugin", channelFeePlugin.address);
    const pluginDefaultsContract = await viem.getContractAt("ETSPluginDefaults", pluginDefaults.address);

    // Return in format compatible with existing tests
    const contracts: IgnitionContracts = {
      WETH: await viem.getContractAt("WETH", weth.address),
      MockUSDCWithAuthorization: await viem.getContractAt("MockUSDCWithAuthorization", mockUsdc.address),
      MockSwapRouter02: await viem.getContractAt("MockSwapRouter02", mockSwapRouter02.address),
      ETSAccessControls: accessControlsContract,
      ETSToken: tokenContract,
      ETSTarget: targetContract,
      ETS: etsCoreContract,
      ETSChannelFactory: channelFactoryContract,
      ETSChannelImplementation: await viem.getContractAt("ETSChannel", channelImplementation.address),
      ChannelApiPolicyPlugin: await viem.getContractAt("ChannelApiPolicyPlugin", channelApiPolicyPlugin.address),
      ChannelApiSettlementRouter: await viem.getContractAt("ChannelApiSettlementRouter", settlementRouter.address),
      ETSChannel: etsChannel,
      secondChannel: secondChannel,
      ChannelCaller: channelCallerMock,
      TaggerGatePlugin: taggerGatePluginContract,
      ChannelFeePlugin: channelFeePluginContract,
      ETSPluginDefaults: pluginDefaultsContract,
    };

    // Get network settings
    const initSettings = getNetworkSettings(31337);

    return { accounts, contracts, initSettings, publicClient, viem, ignition };
  }

  // Use networkHelpers.loadFixture for test optimization
  return networkHelpers.loadFixture(fixture);
}

export type IgnitionFixture = Awaited<ReturnType<typeof loadIgnitionFixture>>;
