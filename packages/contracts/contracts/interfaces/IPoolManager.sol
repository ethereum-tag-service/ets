// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

/// @title Uniswap V4 PoolManager Swap Event Interface
/// @notice Minimal interface for indexing Swap events from the Uniswap V4 PoolManager
/// @dev Only includes the Swap event signature needed for subgraph indexing
/// @dev Reference: https://github.com/Uniswap/v4-core/blob/main/src/PoolManager.sol
interface IPoolManager {
    /// @notice Emitted for swaps between currency0 and currency1
    /// @param id The pool ID (bytes32) - used to identify which TAG coin pool was traded
    /// @param sender The address that initiated the swap
    /// @param amount0 The delta of the balance of currency0 of the pool
    /// @param amount1 The delta of the balance of currency1 of the pool
    /// @param sqrtPriceX96 The sqrt(price) of the pool after the swap, as a Q64.96
    /// @param liquidity The liquidity of the pool after the swap
    /// @param tick The log base 1.0001 of the price of the pool after the swap
    /// @param fee The swap fee in hundredths of a bip
    event Swap(
        bytes32 indexed id,
        address indexed sender,
        int128 amount0,
        int128 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick,
        uint24 fee
    );
}
