import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import hre from "hardhat";
import { http, type Address, createPublicClient, getContract } from "viem";
import { base } from "viem/chains";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load ABIs from JSON files
const ETSAccessControlsArtifact = JSON.parse(
  readFileSync(join(__dirname, "../artifacts/contracts/ETSAccessControls.sol/ETSAccessControls.json"), "utf-8"),
);
const ETSTokenArtifact = JSON.parse(
  readFileSync(join(__dirname, "../artifacts/contracts/ETSToken.sol/ETSToken.json"), "utf-8"),
);
const ETSTargetArtifact = JSON.parse(
  readFileSync(join(__dirname, "../artifacts/contracts/ETSTarget.sol/ETSTarget.json"), "utf-8"),
);
const ETSArtifact = JSON.parse(readFileSync(join(__dirname, "../artifacts/contracts/ETS.sol/ETS.json"), "utf-8"));

/**
 * Validate Address on Base Mainnet
 *
 * This script checks what's deployed at a given address and validates contract details.
 *
 * Usage:
 *   HARDHAT_NETWORK=base tsx scripts/debug/validate-address.ts
 */

async function main() {
  const addressToValidate: Address = "0xa49aACD619dA4E393AB66717F6d5089CF9796e0b";

  console.info("\n🔍 Validating Address on Base Mainnet");
  console.info("=====================================\n");
  console.info(`Address: ${addressToValidate}`);

  // Create viem client for Base Mainnet
  const networkConfig = hre.config.networks.base as any;
  // Handle Hardhat configuration variable objects
  const rpcUrl = networkConfig.url?.value || networkConfig.url;

  if (!rpcUrl || typeof rpcUrl !== "string") {
    throw new Error("Invalid RPC URL configuration");
  }

  console.info(`RPC: ${rpcUrl}\n`);

  const client = createPublicClient({
    chain: base,
    transport: http(rpcUrl),
  });

  const chainId = await client.getChainId();
  console.info(`Network: base (chainId: ${chainId})\n`);

  // Check if address has code (is a contract)
  const code = await client.getCode({ address: addressToValidate });

  if (!code || code === "0x") {
    console.info("❌ No contract deployed at this address (EOA or empty)");
    return;
  }

  console.info("✅ Contract found at address\n");
  console.info(`Code size: ${(code.length - 2) / 2} bytes\n`);

  // Try to identify the contract by checking if it matches known interfaces
  console.info("🔎 Attempting to identify contract...\n");

  // Try ETSAccessControls interface
  try {
    const accessControls = getContract({
      address: addressToValidate,
      abi: ETSAccessControlsArtifact.abi,
      client,
    });

    // Check if it has the channelOwnerToAddress mapping function
    const testAddress: Address = "0x0000000000000000000000000000000000000001";
    const channelAddress = await accessControls.read.getChannelAddressFromOwner([testAddress]);

    console.info("✅ Contract implements ETSAccessControls interface");
    console.info("   - getChannelAddressFromOwner() is callable");
    console.info(`   - Test call result: ${channelAddress}\n`);

    // Try to get owner (if it's an Ownable contract)
    try {
      const owner = await accessControls.read.owner([]);
      console.info(`   - Contract owner: ${owner}`);
    } catch {
      console.info("   - No owner() function (may not be Ownable)");
    }

    // Check if it has role-based access control
    try {
      const DEFAULT_ADMIN_ROLE = await accessControls.read.DEFAULT_ADMIN_ROLE([]);
      console.info(`   - Has DEFAULT_ADMIN_ROLE: ${DEFAULT_ADMIN_ROLE}`);

      // Get admin
      const adminCount = (await accessControls.read.getRoleMemberCount([DEFAULT_ADMIN_ROLE])) as bigint;
      console.info(`   - Admin count: ${adminCount}`);

      if (adminCount > 0n) {
        const admin = await accessControls.read.getRoleMember([DEFAULT_ADMIN_ROLE, 0]);
        console.info(`   - First admin: ${admin}`);
      }
    } catch {
      console.info("   - No role-based access control detected");
    }
  } catch (error) {
    console.info("❌ Contract does not implement ETSAccessControls interface");
    console.info(`   Error: ${error instanceof Error ? error.message : String(error)}\n`);
  }

  // Try other ETS contracts
  const contractTests = [
    {
      name: "ETSToken",
      abi: ETSTokenArtifact.abi,
      test: async (contract: any) => {
        const name = await contract.read.name();
        console.info("✅ Contract implements ETSToken interface");
        console.info(`   - Token name: ${name}\n`);
        return true;
      },
    },
    {
      name: "ETS",
      abi: ETSArtifact.abi,
      test: async (contract: any) => {
        const platform = await contract.read.getPlatformAddress();
        console.info("✅ Contract implements ETS (Core) interface");
        console.info(`   - Platform address: ${platform}\n`);
        return true;
      },
    },
    {
      name: "ETSTarget",
      abi: ETSTargetArtifact.abi,
      test: async (contract: any) => {
        await contract.read.targetExistsAtURI(["test"]);
        console.info("✅ Contract implements ETSTarget interface\n");
        return true;
      },
    },
  ];

  for (const contractTest of contractTests) {
    try {
      const contract = getContract({
        address: addressToValidate,
        abi: contractTest.abi,
        client,
      });

      const matched = await contractTest.test(contract);
      if (matched) return;
    } catch {
      // Contract doesn't implement this interface, try next
    }
  }

  // Check if it's a proxy
  console.info("\n🔎 Checking if contract is a proxy...\n");

  try {
    // EIP-1967 implementation slot
    const implementationSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
    const implementation = await client.getStorageAt({
      address: addressToValidate,
      slot: implementationSlot as `0x${string}`,
    });

    if (implementation && implementation !== "0x0000000000000000000000000000000000000000000000000000000000000000") {
      const implAddress = `0x${implementation.slice(-40)}` as Address;
      console.info("✅ Contract is an EIP-1967 Transparent Proxy");
      console.info(`   Implementation: ${implAddress}\n`);

      // Check implementation code
      const implCode = await client.getCode({ address: implAddress });
      if (implCode && implCode !== "0x") {
        console.info(`   Implementation code size: ${(implCode.length - 2) / 2} bytes`);
      }
    } else {
      console.info("ℹ️  Not an EIP-1967 proxy (or implementation slot is zero)");
    }
  } catch {
    console.info("ℹ️  Could not check proxy implementation slot");
  }

  console.info("\n✅ Validation complete\n");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
