import path from "node:path";
import hardhatToolboxViem from "@nomicfoundation/hardhat-toolbox-viem";
import hardhatVerify from "@nomicfoundation/hardhat-verify";
import * as dotenv from "dotenv";
import type { HardhatUserConfig } from "hardhat/config";
import { buildNetworks, logActiveNetwork } from "./config/resolve.js";

// Load environment variables from monorepo root
// Priority: .env.local > .env
const rootDir = path.resolve(import.meta.dirname, "../..");
dotenv.config({ path: path.resolve(rootDir, ".env.local") });
dotenv.config({ path: path.resolve(rootDir, ".env") });

logActiveNetwork();

// One build profile for tests AND deployments. Hardhat 3 compiles
// `ignition deploy` with the `production` profile; when only a default
// profile is configured it clones compiler *versions* into production and
// drops every `settings` block (optimizer runs, viaIR, evmVersion), which
// produced an undeployable 27.9 KB ETS. Declaring both profiles from this
// object keeps tested and deployed bytecode identical.
const buildProfile = {
  compilers: [
    {
      version: "0.8.12",
      settings: {
        optimizer: {
          enabled: true,
          runs: 200,
        },
      },
    },
  ],
  overrides: {
    // ETS.sol uses transient storage (EIP-1153) for the spec §9
    // per-transaction accumulator, which needs a Cancun-capable compiler;
    // Base has supported Cancun opcodes since Ecotone.
    "contracts/ETS.sol": {
      version: "0.8.28",
      settings: {
        evmVersion: "cancun",
        optimizer: {
          enabled: true,
          runs: 1,
        },
        metadata: {
          bytecodeHash: "none",
        },
        debug: {
          revertStrings: "strip",
        },
        viaIR: true,
      },
    },
    "contracts/channels/ETSChannel.sol": {
      version: "0.8.12",
      settings: {
        optimizer: {
          enabled: true,
          runs: 1,
        },
        metadata: {
          bytecodeHash: "none",
        },
        debug: {
          revertStrings: "strip",
        },
        viaIR: true,
      },
    },
    // Imports ETS.sol, so it compiles with the same Cancun-capable compiler.
    "contracts/test/UUPSTesting.sol": {
      version: "0.8.28",
      settings: {
        evmVersion: "cancun",
        optimizer: {
          enabled: true,
          runs: 1,
        },
        metadata: {
          bytecodeHash: "none",
        },
        debug: {
          revertStrings: "strip",
        },
        viaIR: true,
      },
    },
  },
};

const config: HardhatUserConfig = {
  plugins: [hardhatToolboxViem, hardhatVerify],
  solidity: {
    npmFilesToBuild: [
      "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol",
      "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol",
      "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol",
    ],
    profiles: {
      default: buildProfile,
      production: buildProfile,
    },
  },
  networks: buildNetworks(),
  verify: {
    etherscan: {
      apiKey: process.env.BASESCAN_API_KEY || "",
    },
  },
};

export default config;
