// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IBeforeActionPlugin } from "../interfaces/IBeforeActionPlugin.sol";
import { IETSChannelPlugin } from "../interfaces/IETSChannelPlugin.sol";
import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

/**
 * @title RateLimiterPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Opt-in before-action plugin that limits tags per tagger per time window.
 *
 * @dev Singleton contract deployed once per chain, shared by all channels.
 * Per-channel configuration is stored in mappings keyed by channel address.
 *
 * Default (uninitialized): maxTags = 0 = disabled (wide open).
 * REMOVE actions are skipped (don't count toward limit).
 * Structs use uint128 to pack two values per storage slot.
 */
contract RateLimiterPlugin is ERC165, IBeforeActionPlugin {
    struct RateLimitConfig {
        uint128 maxTags;
        uint128 windowSeconds;
    }

    struct TaggerWindow {
        uint128 count;
        uint128 windowStart;
    }

    mapping(address => RateLimitConfig) public channelConfig;
    mapping(address => mapping(address => TaggerWindow)) public taggerWindows;

    // ============ EVENTS ============

    event RateLimitChanged(address indexed channel, uint128 maxTags, uint128 windowSeconds);

    // ============ ERRORS ============

    error CallerNotChannel();
    error CallerNotChannelOwner();
    error InvalidWindowSeconds();
    error RateLimitExceeded(uint256 requested, uint256 remaining);

    // ============ MODIFIERS ============

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    // ============ BEFORE ACTION ============

    /// @notice Enforces per-tagger rate limits for the given channel.
    /// @dev Only callable by the channel contract during tag dispatch. Caller
    ///      validation prevents external griefing of tagger rate-limit counters.
    function beforeAction(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external override {
        RateLimitConfig storage config = channelConfig[_channel];

        // Disabled when maxTags = 0
        if (config.maxTags == 0) return;

        // REMOVE actions don't count toward limit
        if (_action == IETS.TaggingAction.REMOVE) return;

        // Only the channel contract may call this (prevents griefing)
        if (msg.sender != _channel) revert CallerNotChannel();

        TaggerWindow storage window = taggerWindows[_channel][_tagger];

        // Reset window if expired
        if (block.timestamp >= uint256(window.windowStart) + uint256(config.windowSeconds)) {
            window.count = 0;
            window.windowStart = uint128(block.timestamp);
        }

        uint256 newCount = uint256(window.count) + _rawInput.tagStrings.length;
        if (newCount > uint256(config.maxTags)) {
            revert RateLimitExceeded(_rawInput.tagStrings.length, uint256(config.maxTags) - uint256(window.count));
        }

        window.count = uint128(newCount);
    }

    // ============ ADMIN FUNCTIONS ============

    /// @notice Sets the rate limit for a channel.
    /// @param _channel The channel address.
    /// @param _maxTags Maximum tags per tagger per window (0 = disabled).
    /// @param _windowSeconds Window duration in seconds (must be >0 when maxTags >0).
    function setRateLimit(
        address _channel,
        uint128 _maxTags,
        uint128 _windowSeconds
    ) external onlyChannelOwner(_channel) {
        if (_maxTags > 0 && _windowSeconds == 0) revert InvalidWindowSeconds();

        channelConfig[_channel] = RateLimitConfig(_maxTags, _windowSeconds);
        emit RateLimitChanged(_channel, _maxTags, _windowSeconds);
    }

    // ============ VIEW HELPERS ============

    /// @notice Returns remaining tag quota for a tagger on a channel.
    function getRemainingTags(address _channel, address _tagger) external view returns (uint256) {
        RateLimitConfig storage config = channelConfig[_channel];

        // Disabled = unlimited
        if (config.maxTags == 0) return type(uint256).max;

        TaggerWindow storage window = taggerWindows[_channel][_tagger];

        // Window expired = full quota
        if (block.timestamp >= uint256(window.windowStart) + uint256(config.windowSeconds)) {
            return uint256(config.maxTags);
        }

        if (window.count >= config.maxTags) return 0;
        return uint256(config.maxTags) - uint256(window.count);
    }

    /// @notice Returns the rate limit configuration for a channel.
    function getConfig(address _channel) external view returns (uint128 maxTags, uint128 windowSeconds) {
        RateLimitConfig storage config = channelConfig[_channel];
        return (config.maxTags, config.windowSeconds);
    }

    // ============ PLUGIN METADATA ============

    function pluginName() external pure override returns (string memory) {
        return "RateLimiterPlugin";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "0.0.1";
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IBeforeActionPlugin).interfaceId ||
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
