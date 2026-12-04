import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts";
import { Release } from "../generated/schema";
import { ZERO } from "../utils/helpers";

// Deployment addresses for Base Sepolia (chain 84532) - baseSepolia deployment
// These are used for lazy initialization when forking from recent blocks
// that miss the Initialized events emitted at deployment
// Updated for Issue #557 - Sequential Tag ID architecture
function getEtsAddress(): string {
  return "0x0AEE8705DF7fAaA63a76Cd82d7DF65143F086B2b";
}

function getEtsAccessControlsAddress(): string {
  return "0x8F2431ed1FB43d268Aa944399C1a4A81099F82Ac";
}

function getEtsTokenAddress(): string {
  return "0xBcDD17ae806CE6084d03BE783db94DEAc3B5dd7f";
}

function getEtsTargetAddress(): string {
  return "0xB3e4B9A789e1aB04a802599e2e20dA61c0761510";
}

// WETH address on Base/Base Sepolia (same for both networks)
// Source: https://docs.base.org/docs/base-contracts
function getWethAddress(): string {
  return "0x4200000000000000000000000000000000000006";
}

export function ensureRelease(): Release {
  let release = Release.load("ETSRelease");
  if (release === null) {
    release = new Release("ETSRelease");

    // Initialize directly with actual addresses for Anvil forks
    // that miss the Initialized events emitted at deployment
    release.ets = getEtsAddress();
    release.etsVersion = GraphBigInt.fromI32(1);
    release.etsVersionDate = ZERO;

    release.etsAccessControls = getEtsAccessControlsAddress();
    release.etsAccessControlsVersion = GraphBigInt.fromI32(1);
    release.etsAccessControlsVersionDate = ZERO;

    release.etsToken = getEtsTokenAddress();
    release.etsTokenVersion = GraphBigInt.fromI32(1);
    release.etsTokenVersionDate = ZERO;

    release.etsTarget = getEtsTargetAddress();
    release.etsTargetVersion = GraphBigInt.fromI32(1);
    release.etsTargetVersionDate = ZERO;

    // WETH address for V4 currency ordering
    release.weth = getWethAddress();

    release.save();
  }

  return release as Release;
}
