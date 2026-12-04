// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

/// @notice Minimal interface for the Clanker v4 factory.
/// @dev Based on Clanker v4 deployment config documentation
/// @dev https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/deployment-config
interface IClanker {
    /// @notice Emitted when a new token is deployed via the Clanker factory
    /// @param msgSender Address that called deployToken
    /// @param tokenAddress Address of the deployed token (indexed for lookup)
    /// @param tokenAdmin Admin address for the token (indexed)
    /// @param tokenImage Token image URL
    /// @param tokenName Token name
    /// @param tokenSymbol Token symbol
    /// @param tokenMetadata Token metadata JSON
    /// @param tokenContext Immutable context string
    /// @param startingTick Initial pool tick
    /// @param poolHook Uniswap V4 hook address
    /// @param poolId Uniswap V4 pool ID
    /// @param pairedToken Token paired in pool (e.g., WETH)
    /// @param locker Locker contract address
    /// @param mevModule MEV protection module address
    /// @param extensionsSupply Total supply allocated to extensions
    /// @param extensions Array of extension contract addresses
    event TokenCreated(
        address msgSender,
        address indexed tokenAddress,
        address indexed tokenAdmin,
        string tokenImage,
        string tokenName,
        string tokenSymbol,
        string tokenMetadata,
        string tokenContext,
        int24 startingTick,
        address poolHook,
        bytes32 poolId,
        address pairedToken,
        address locker,
        address mevModule,
        uint256 extensionsSupply,
        address[] extensions
    );

    /**
     * @notice Deployment function for new Clanker token launches. Callable by anyone.
     * @param deploymentConfig Complete configuration for token, pool, locker, and extensions
     * @return tokenAddress The address of the deployed Clanker token
     */
    function deployToken(DeploymentConfig memory deploymentConfig) external payable returns (address tokenAddress);

    struct DeploymentConfig {
        TokenConfig tokenConfig;
        PoolConfig poolConfig;
        LockerConfig lockerConfig;
        MevModuleConfig mevModuleConfig;
        ExtensionConfig[] extensionConfigs;
    }

    struct TokenConfig {
        address tokenAdmin; // Manages admin rights, can update image/metadata
        string name; // Token name
        string symbol; // Token symbol
        bytes32 salt; // Deterministic deployment salt (for CREATE2)
        string image; // Token image URL (tokenAdmin can update)
        string metadata; // Token metadata JSON (tokenAdmin can update)
        string context; // Immutable context string
        uint256 originatingChainId; // Chain ID where token originates
    }

    struct PoolConfig {
        address hook; // Uniswap V4 hook address
        address pairedToken; // Token paired with in pool (e.g., WETH)
        int24 tickIfToken0IsClanker; // Initial tick if Clanker token is token0
        int24 tickSpacing; // Pool tick spacing
        bytes poolData; // Additional pool configuration data
    }

    struct LockerConfig {
        address locker; // Locker contract address
        // Reward distribution
        address[] rewardAdmins; // Addresses that manage rewards
        address[] rewardRecipients; // Addresses that receive rewards
        uint16[] rewardBps; // Basis points for each recipient (out of 10000)
        // Liquidity positioning
        int24[] tickLower; // Lower ticks for liquidity positions
        int24[] tickUpper; // Upper ticks for liquidity positions
        uint16[] positionBps; // Basis points allocated to each position
        bytes lockerData; // Additional locker configuration data
    }

    struct ExtensionConfig {
        address extension; // Extension contract address
        uint256 msgValue; // ETH to send to extension
        uint16 extensionBps; // Basis points allocated to extension
        bytes extensionData; // Extension-specific data
    }

    struct MevModuleConfig {
        address mevModule; // MEV protection module address
        bytes mevModuleData; // MEV module configuration data
    }
}
