/**
 * Trading helper utilities for integration tests.
 *
 * Provides functions for executing WETH/TAG swaps via Uniswap V4 Universal Router
 * on Clanker pools (WETH/TAG pairs with dynamic fee hooks).
 */

import {
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  encodeAbiParameters,
  formatEther,
  parseAbiParameters,
  parseEther,
} from "viem";
import { CLANKER_ADDRESSES, type ClankerChain } from "../../../config/clanker.js";

// =============================================================================
// CONFIGURATION
// =============================================================================

/**
 * Universal Router V4 addresses per chain
 * Source: https://docs.uniswap.org/contracts/v4/deployments
 */
export const UNIVERSAL_ROUTER_ADDRESSES: Record<ClankerChain, Address> = {
  base: "0x6fF5693b99212Da76ad316178A184AB56D299b43" as Address,
  baseSepolia: "0x492E6456D9528771018DeB9E87ef7750EF184104" as Address,
};

/**
 * Permit2 is the same across all chains
 */
export const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address;

/**
 * Pool configuration for Clanker V4 pools
 * IMPORTANT: Clanker uses dynamic fee hooks, so fee must be DYNAMIC_FEE_FLAG
 */
export const DYNAMIC_FEE_FLAG = 0x800000;
export const TICK_SPACING = 200;

// =============================================================================
// ABIs
// =============================================================================

export const ERC20_ABI = [
  {
    inputs: [{ name: "account", type: "address" }],
    name: "balanceOf",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    name: "approve",
    outputs: [{ type: "bool" }],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    name: "allowance",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

export const WETH_ABI = [
  ...ERC20_ABI,
  {
    inputs: [],
    name: "deposit",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;

export const PERMIT2_ABI = [
  {
    inputs: [
      { name: "token", type: "address" },
      { name: "spender", type: "address" },
      { name: "amount", type: "uint160" },
      { name: "expiration", type: "uint48" },
    ],
    name: "approve",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { name: "owner", type: "address" },
      { name: "token", type: "address" },
      { name: "spender", type: "address" },
    ],
    name: "allowance",
    outputs: [
      { name: "amount", type: "uint160" },
      { name: "expiration", type: "uint48" },
      { name: "nonce", type: "uint48" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

export const UNIVERSAL_ROUTER_ABI = [
  {
    inputs: [
      { name: "commands", type: "bytes" },
      { name: "inputs", type: "bytes[]" },
      { name: "deadline", type: "uint256" },
    ],
    name: "execute",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;

// Universal Router V4 Swap Commands
const Commands = { V4_SWAP: "0x10" as Hex };
const Actions = {
  SWAP_EXACT_IN_SINGLE: "0x06" as Hex,
  SETTLE_ALL: "0x0c" as Hex,
  TAKE_ALL: "0x0f" as Hex,
};

// =============================================================================
// Types
// =============================================================================

export interface SwapResult {
  success: boolean;
  hash?: Hex;
  error?: string;
}

export interface TradingConfig {
  chain: ClankerChain;
  weth: Address;
  hook: Address;
  universalRouter: Address;
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Get trading configuration for a specific chain.
 */
export function getTradingConfig(chain: ClankerChain): TradingConfig {
  const addresses = CLANKER_ADDRESSES[chain];
  return {
    chain,
    weth: addresses.pairedToken,
    hook: addresses.hook,
    universalRouter: UNIVERSAL_ROUTER_ADDRESSES[chain],
  };
}

/**
 * Determine PoolKey currency ordering and swap direction.
 * In Uniswap V4, currency0 must be < currency1 (by address comparison).
 *
 * @param inputToken - The token being sold (e.g., WETH for a buy)
 * @param outputToken - The token being bought (e.g., TAG)
 * @returns currency0, currency1, and zeroForOne (true if input is currency0)
 */
export function orderCurrencies(
  inputToken: Address,
  outputToken: Address,
): { currency0: Address; currency1: Address; zeroForOne: boolean } {
  const inputLower = inputToken.toLowerCase();
  const outputLower = outputToken.toLowerCase();

  if (inputLower < outputLower) {
    // Input token is currency0, so zeroForOne = true (selling currency0 for currency1)
    return { currency0: inputToken, currency1: outputToken, zeroForOne: true };
  }
  // Input token is currency1, so zeroForOne = false (selling currency1 for currency0)
  return { currency0: outputToken, currency1: inputToken, zeroForOne: false };
}

// =============================================================================
// Core Trading Functions
// =============================================================================

/**
 * Wrap ETH to WETH for trading.
 * Much simpler than whale impersonation - just deposits ETH!
 */
export async function acquireWeth(
  walletClient: WalletClient,
  publicClient: PublicClient,
  traderAddress: Address,
  amount: bigint,
  weth: Address,
): Promise<void> {
  // Check current WETH balance
  const currentBalance = await publicClient.readContract({
    address: weth,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [traderAddress],
  });

  if (currentBalance >= amount) {
    return; // Already have enough WETH
  }

  const needed = amount - currentBalance + parseEther("0.001"); // Small buffer for gas

  // Check ETH balance
  const ethBalance = await publicClient.getBalance({ address: traderAddress });
  if (ethBalance < needed + parseEther("0.001")) {
    throw new Error(`Insufficient ETH. Need ${formatEther(needed)} but have ${formatEther(ethBalance)}`);
  }

  // Wrap ETH to WETH
  const hash = await walletClient.writeContract({
    address: weth,
    abi: WETH_ABI,
    functionName: "deposit",
    value: needed,
  });
  await publicClient.waitForTransactionReceipt({ hash });
}

/**
 * Setup Permit2 approvals for WETH trading.
 * Checks and refreshes approvals if expired or insufficient.
 */
export async function setupPermit2Approvals(
  walletClient: WalletClient,
  publicClient: PublicClient,
  traderAddress: Address,
  weth: Address,
  universalRouter: Address,
): Promise<void> {
  const shortAddr = traderAddress.slice(0, 10);

  // Check WETH balance first
  const wethBalance = await publicClient.readContract({
    address: weth,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [traderAddress],
  });
  console.log(`   [${shortAddr}] WETH balance: ${formatEther(wethBalance)}`);

  // Check if WETH is already approved to Permit2
  const permit2Allowance = await publicClient.readContract({
    address: weth,
    abi: ERC20_ABI,
    functionName: "allowance",
    args: [traderAddress, PERMIT2],
  });
  console.log(`   [${shortAddr}] WETH→Permit2 allowance: ${formatEther(permit2Allowance)}`);

  if (permit2Allowance < parseEther("1000")) {
    console.log(`   [${shortAddr}] Approving WETH→Permit2...`);
    const approvePermit2Hash = await walletClient.writeContract({
      address: weth,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [PERMIT2, 2n ** 256n - 1n],
    });
    await publicClient.waitForTransactionReceipt({ hash: approvePermit2Hash });
    console.log(`   [${shortAddr}] ✓ WETH→Permit2 approved`);
  }

  // Check current Permit2 allowance for Universal Router
  const [amount, expiration] = await publicClient.readContract({
    address: PERMIT2,
    abi: PERMIT2_ABI,
    functionName: "allowance",
    args: [traderAddress, weth, universalRouter],
  });

  const currentTimestamp = BigInt(Math.floor(Date.now() / 1000));
  const minAmount = parseEther("100"); // Require at least 100 WETH allowance

  console.log(
    `   [${shortAddr}] Permit2→Router allowance: ${formatEther(BigInt(amount))}, expires: ${expiration > currentTimestamp ? "valid" : "EXPIRED"}`,
  );

  // Only re-approve if expired or insufficient amount
  if (expiration < currentTimestamp || amount < minAmount) {
    console.log(`   [${shortAddr}] Approving Permit2→Router...`);
    // Set expiration to 1 year from now
    const newExpiration = Number(currentTimestamp) + 365 * 24 * 60 * 60;
    const permit2ApproveHash = await walletClient.writeContract({
      address: PERMIT2,
      abi: PERMIT2_ABI,
      functionName: "approve",
      args: [weth, universalRouter, BigInt("0xFFFFFFFFFFFFFFFF"), newExpiration],
    });
    await publicClient.waitForTransactionReceipt({ hash: permit2ApproveHash });
    console.log(`   [${shortAddr}] ✓ Permit2→Router approved`);
  }
}

/**
 * Execute a WETH → TAG swap via Universal Router V4.
 *
 * @param walletClient - Wallet client for signing transactions
 * @param publicClient - Public client for reading state
 * @param tagAddress - TAG coin address to buy
 * @param amount - Amount of WETH to swap
 * @param config - Trading configuration (chain-specific addresses)
 * @returns SwapResult with success status and transaction hash
 */
export async function executeSwap(
  walletClient: WalletClient,
  publicClient: PublicClient,
  tagAddress: Address,
  amount: bigint,
  config: TradingConfig,
): Promise<SwapResult> {
  try {
    // Determine currency ordering (required by Uniswap V4)
    const { currency0, currency1, zeroForOne } = orderCurrencies(config.weth, tagAddress);

    const poolKey = {
      currency0,
      currency1,
      fee: DYNAMIC_FEE_FLAG,
      tickSpacing: TICK_SPACING,
      hooks: config.hook,
    };

    const commands = Commands.V4_SWAP;
    const actions = (Actions.SWAP_EXACT_IN_SINGLE + Actions.SETTLE_ALL.slice(2) + Actions.TAKE_ALL.slice(2)) as Hex;

    const swapParams = encodeAbiParameters(
      parseAbiParameters(
        "((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)",
      ),
      [
        {
          poolKey: {
            currency0: poolKey.currency0,
            currency1: poolKey.currency1,
            fee: poolKey.fee,
            tickSpacing: poolKey.tickSpacing,
            hooks: poolKey.hooks,
          },
          zeroForOne,
          amountIn: amount as bigint & { _tag: "uint128" },
          amountOutMinimum: 0n as bigint & { _tag: "uint128" },
          hookData: "0x" as Hex,
        },
      ],
    );

    // Settle WETH (input token)
    const settleParams = encodeAbiParameters(parseAbiParameters("address, uint256"), [config.weth, amount]);

    // Take TAG (output token)
    const takeParams = encodeAbiParameters(parseAbiParameters("address, uint256"), [tagAddress, 0n]);

    const params_array = [swapParams, settleParams, takeParams];
    const inputs = [encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [actions, params_array])];

    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);

    const hash = await walletClient.writeContract({
      address: config.universalRouter,
      abi: UNIVERSAL_ROUTER_ABI,
      functionName: "execute",
      args: [commands, inputs, deadline],
    });

    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    return { success: receipt.status === "success", hash };
  } catch (error) {
    // Extract detailed error info
    let errorMessage = "Unknown error";

    // Try multiple ways to get error details
    if (error instanceof Error) {
      errorMessage = error.message;
      // Check for nested cause (viem often wraps errors)
      if ("cause" in error && error.cause instanceof Error) {
        errorMessage = `${error.message} | Cause: ${error.cause.message}`;
      }
      // Check for shortMessage (viem-specific)
      if ("shortMessage" in error && typeof (error as { shortMessage?: string }).shortMessage === "string") {
        errorMessage = (error as { shortMessage: string }).shortMessage;
      }
    } else if (typeof error === "string") {
      errorMessage = error;
    } else if (error && typeof error === "object") {
      // Try to stringify the error object
      errorMessage = JSON.stringify(error).slice(0, 500);
    }

    // Try to decode WrappedError(address,bytes4,bytes,bytes) - selector 0x90bfb865
    if (errorMessage.includes("0x90bfb865") || errorMessage.includes("WrappedError")) {
      // Look for the full revert data in the error
      const hexMatch = errorMessage.match(/0x90bfb865[0-9a-fA-F]+/);
      if (hexMatch) {
        const fullData = hexMatch[0];
        // Skip selector (8 chars), first 3 params (192 chars each = 576), get inner selector
        // WrappedError has: address (32 bytes), bytes4 (32 bytes padded), bytes offset, bytes offset
        // The inner selector is at offset 32+32 = 64 bytes = 128 hex chars after selector
        if (fullData.length > 8 + 128) {
          const innerSelector = `0x${fullData.slice(8 + 128 - 8, 8 + 128)}`;
          errorMessage = `WrappedError with inner selector: ${innerSelector}. Full data: ${fullData.slice(0, 200)}...`;
        }
      }
    }

    console.log("   Swap error details:", errorMessage.slice(0, 300));

    return {
      success: false,
      error: errorMessage,
    };
  }
}

/**
 * Execute a complete trade: acquire WETH, setup approvals, and swap.
 * Convenience wrapper for integration tests.
 */
export async function executeTrade(
  walletClient: WalletClient,
  publicClient: PublicClient,
  traderAddress: Address,
  tagAddress: Address,
  amount: bigint,
  config: TradingConfig,
): Promise<SwapResult> {
  // Ensure trader has WETH
  await acquireWeth(walletClient, publicClient, traderAddress, amount, config.weth);

  // Setup approvals (idempotent)
  await setupPermit2Approvals(walletClient, publicClient, traderAddress, config.weth, config.universalRouter);

  // Execute swap
  return executeSwap(walletClient, publicClient, tagAddress, amount, config);
}

/**
 * Get TAG token balance for an address.
 */
export async function getTagBalance(
  publicClient: PublicClient,
  tagAddress: Address,
  accountAddress: Address,
): Promise<bigint> {
  return publicClient.readContract({
    address: tagAddress,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [accountAddress],
  });
}

/**
 * Get WETH balance for an address.
 */
export async function getWethBalance(
  publicClient: PublicClient,
  weth: Address,
  accountAddress: Address,
): Promise<bigint> {
  return publicClient.readContract({
    address: weth,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [accountAddress],
  });
}
