// SPDX-License-Identifier: MIT

/**
 * @title ETSPluginDefaults
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Protocol-owned registry of default plugins installed on every new channel.
 *
 * @dev Deployed once per chain. The factory stores a reference to this contract
 * set at construction (no setter provided). The defaults *content* is mutable
 * via `setDefaults()`. To change the registry contract itself, redeploy the factory.
 *
 * Owner is set to the deployer (Ownable default). In production this should be
 * the protocol multisig / platform address.
 */

pragma solidity ^0.8.10;

import { IETSChannel } from "./interfaces/IETSChannel.sol";
import { IETSPluginDefaults } from "./interfaces/IETSPluginDefaults.sol";
import { IETSChannelPlugin } from "./interfaces/IETSChannelPlugin.sol";
import { IAccessGatePlugin } from "./interfaces/IAccessGatePlugin.sol";
import { IFeePlugin } from "./interfaces/IFeePlugin.sol";
import { IBeforeActionPlugin } from "./interfaces/IBeforeActionPlugin.sol";
import { IAfterActionPlugin } from "./interfaces/IAfterActionPlugin.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { ERC165Checker } from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";

contract ETSPluginDefaults is IETSPluginDefaults, Ownable {
    using ERC165Checker for address;

    // ============ CONSTANTS ============

    uint256 public constant MAX_DEFAULTS = 10;

    // ============ STATE ============

    IETSChannel.DefaultPlugin[] private _defaults;

    // ============ EVENTS ============

    event DefaultsUpdated(uint256 count);

    // ============ ERRORS ============

    error ZeroAddressPlugin();
    error DuplicatePlugin(address plugin);
    error TooManyDefaults(uint256 count, uint256 max);
    error InvalidHookType(uint8 hookType);
    error PluginInterfaceNotSupported(address plugin, IETSChannel.HookType hookType);

    // ============ ADMIN ============

    /// @notice Replace the entire default plugin list.
    /// @dev Deletes existing defaults, then validates and stores the new list.
    /// Reverts on address(0), duplicate plugin addresses, invalid hookType,
    /// or plugins that fail ERC-165 interface checks. Passing an empty array
    /// clears all defaults.
    /// @param defaults New array of default plugins.
    function setDefaults(IETSChannel.DefaultPlugin[] calldata defaults) external onlyOwner {
        if (defaults.length > MAX_DEFAULTS) revert TooManyDefaults(defaults.length, MAX_DEFAULTS);

        // Clear existing
        delete _defaults;

        for (uint256 i; i < defaults.length; ++i) {
            if (defaults[i].plugin == address(0)) revert ZeroAddressPlugin();

            // Reject duplicate addresses within the input array
            for (uint256 j; j < i; ++j) {
                if (defaults[j].plugin == defaults[i].plugin) {
                    revert DuplicatePlugin(defaults[i].plugin);
                }
            }

            // Validate ERC-165 interface support for the declared hookType
            _validatePluginInterface(defaults[i].plugin, defaults[i].hookType);

            _defaults.push(defaults[i]);
        }

        emit DefaultsUpdated(defaults.length);
    }

    // ============ VIEW ============

    /// @inheritdoc IETSPluginDefaults
    function getDefaults() external view returns (IETSChannel.DefaultPlugin[] memory) {
        return _defaults;
    }

    /// @inheritdoc IETSPluginDefaults
    function getDefaultsCount() external view returns (uint256) {
        return _defaults.length;
    }

    // ============ INTERNAL ============

    /// @dev Validates that `plugin` supports both the base IETSChannelPlugin interface
    /// and the hook-specific interface for `hookType`. Reverts on invalid hookType.
    function _validatePluginInterface(address plugin, IETSChannel.HookType hookType) private view {
        if (!plugin.supportsInterface(type(IETSChannelPlugin).interfaceId)) {
            revert PluginInterfaceNotSupported(plugin, hookType);
        }
        bytes4 specificIface = _getInterfaceForHookType(hookType);
        if (!plugin.supportsInterface(specificIface)) {
            revert PluginInterfaceNotSupported(plugin, hookType);
        }
    }

    /// @dev Maps a HookType to its ERC-165 interface ID. Reverts on unknown values.
    function _getInterfaceForHookType(IETSChannel.HookType hookType) private pure returns (bytes4) {
        if (hookType == IETSChannel.HookType.ACCESS_GATE) return type(IAccessGatePlugin).interfaceId;
        if (hookType == IETSChannel.HookType.FEE) return type(IFeePlugin).interfaceId;
        if (hookType == IETSChannel.HookType.BEFORE) return type(IBeforeActionPlugin).interfaceId;
        if (hookType == IETSChannel.HookType.AFTER) return type(IAfterActionPlugin).interfaceId;
        revert InvalidHookType(uint8(hookType));
    }
}
