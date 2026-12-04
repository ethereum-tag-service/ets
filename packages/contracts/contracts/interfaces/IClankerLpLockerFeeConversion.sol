// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

/// @notice Interface for ClankerLpLockerFeeConversion
/// @dev Used for subgraph indexing of ClaimedRewards events
/// @dev See: https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/fee-management-contracts/clankerlplockerfeeconversion
interface IClankerLpLockerFeeConversion {
    /// @notice Fee accumulation preference for reward recipients
    enum FeeIn {
        Both, // Receive fees in both tokens
        Paired, // Receive fees only in paired token (e.g., WETH)
        Clanker // Receive fees only in deployed token
    }

    /// @notice Configuration struct for fee preferences
    /// @dev feePreference array length must match rewardRecipients length in LockerConfig
    struct LpFeeConversionInfo {
        FeeIn[] feePreference;
    }

    /// @notice Emitted when rewards are claimed from the LP position
    /// @param token The TAG coin address
    /// @param amount0 Total amount of currency0 collected
    /// @param amount1 Total amount of currency1 collected
    /// @param rewards0 Per-recipient amounts in currency0
    /// @param rewards1 Per-recipient amounts in currency1
    event ClaimedRewards(
        address indexed token,
        uint256 amount0,
        uint256 amount1,
        uint256[] rewards0,
        uint256[] rewards1
    );
}
