// SPDX-License-Identifier: MIT

/**
 * @title ETSChannelPluginLib
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Internal library for ETS channel plugin management and dispatch.
 *
 * @dev Extracted from ETSChannel.sol for readability. All functions use internal
 * or private visibility, so the compiler inlines them at each call site — no
 * delegatecall, same runtime cost as if the code were written directly in the contract.
 *
 * Events and errors are re-declared here because libraries cannot inherit interfaces.
 * They produce identical topic hashes / selectors to IETSChannel's declarations because
 * the enum type resolves to the same uint8 ABI encoding.
 */

pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IETSChannelPlugin } from "../interfaces/IETSChannelPlugin.sol";
import { IAccessGatePlugin } from "../interfaces/IAccessGatePlugin.sol";
import { IFeePlugin } from "../interfaces/IFeePlugin.sol";
import { IBeforeActionPlugin } from "../interfaces/IBeforeActionPlugin.sol";
import { IAfterActionPlugin } from "../interfaces/IAfterActionPlugin.sol";
import { ETSChannelPluginStorage } from "./ETSChannelPluginStorage.sol";
import { ERC165CheckerUpgradeable } from "@openzeppelin/contracts-upgradeable/utils/introspection/ERC165CheckerUpgradeable.sol";

library ETSChannelPluginLib {
    using ERC165CheckerUpgradeable for address;

    // ============ EVENTS (must match IETSChannel signatures) ============

    event PluginInstalled(address indexed plugin, IETSChannel.HookType indexed hookType);
    event PluginRemoved(address indexed plugin, IETSChannel.HookType indexed hookType);
    event PluginsReordered(IETSChannel.HookType indexed hookType);
    event AfterActionPluginFailed(address indexed plugin, bytes reason);

    // ============ ERRORS (must match IETSChannel selectors) ============

    error PluginAlreadyInstalled(address plugin);
    error PluginNotInstalled(address plugin);
    error PluginInterfaceNotSupported(address plugin, IETSChannel.HookType hookType);
    error PluginArrayLengthMismatch(IETSChannel.HookType hookType);
    error AccessGateDenied(address plugin, address tagger);
    error DuplicateInReorder();
    error InvalidHookType(uint8 hookType);

    // ============ MANAGEMENT ============

    /// @dev Installs `plugin` for the given `hookType`. Validates ERC-165 support
    /// for both IETSChannelPlugin and the hook-specific interface.
    function installPlugin(
        ETSChannelPluginStorage.PluginData storage $,
        address plugin,
        IETSChannel.HookType hookType
    ) internal {
        if ($.installed[plugin]) revert PluginAlreadyInstalled(plugin);

        // Validate base IETSChannelPlugin interface
        if (!plugin.supportsInterface(type(IETSChannelPlugin).interfaceId)) {
            revert PluginInterfaceNotSupported(plugin, hookType);
        }
        // Validate specific hook interface
        bytes4 specificIface = getInterfaceForHookType(hookType);
        if (!plugin.supportsInterface(specificIface)) {
            revert PluginInterfaceNotSupported(plugin, hookType);
        }

        getPluginArray($, hookType).push(plugin);
        $.installed[plugin] = true;
        emit PluginInstalled(plugin, hookType);
    }

    /// @dev Removes `plugin` from whichever hook array contains it and clears
    /// its installed flag and config. Reverts if not found in any hook array.
    function removePlugin(ETSChannelPluginStorage.PluginData storage $, address plugin) internal {
        if (!$.installed[plugin]) revert PluginNotInstalled(plugin);

        bool found = false;
        // Search all hook type arrays
        uint256 hookTypeCount = uint256(type(IETSChannel.HookType).max) + 1;
        for (uint256 h; h < hookTypeCount; ++h) {
            IETSChannel.HookType hookType = IETSChannel.HookType(h);
            address[] storage arr = getPluginArray($, hookType);
            for (uint256 i; i < arr.length; ++i) {
                if (arr[i] == plugin) {
                    // Swap-and-pop
                    arr[i] = arr[arr.length - 1];
                    arr.pop();
                    emit PluginRemoved(plugin, hookType);
                    found = true;
                    break;
                }
            }
            if (found) break;
        }

        // State inconsistency: installed flag set but plugin absent from all hook arrays.
        if (!found) revert PluginNotInstalled(plugin);

        $.installed[plugin] = false;
        delete $.pluginConfig[plugin];
    }

    /// @dev Replaces the plugin array for `hookType` with `newOrder`. The new
    /// array must contain exactly the same addresses (no additions or removals).
    function reorderPlugins(
        ETSChannelPluginStorage.PluginData storage $,
        IETSChannel.HookType hookType,
        address[] calldata newOrder
    ) internal {
        address[] storage arr = getPluginArray($, hookType);
        if (newOrder.length != arr.length) revert PluginArrayLengthMismatch(hookType);

        validateReorder($, arr, newOrder);

        // Overwrite the array
        for (uint256 i; i < newOrder.length; ++i) {
            arr[i] = newOrder[i];
        }
        emit PluginsReordered(hookType);
    }

    // ============ DISPATCH ============

    /// @dev Runs access-gate checks (STATICCALL, revert on false) then
    /// before-action hooks (revert propagates). Skipped when plugins disabled.
    function dispatchPreHooks(
        ETSChannelPluginStorage.PluginData storage $,
        IETS.TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        IETS.TaggingAction _action
    ) internal {
        if (!$.pluginsEnabled) return;

        // Access gates (canTag is view/STATICCALL — revert on false)
        address[] storage gates = $.accessGates;
        for (uint256 i; i < gates.length; ++i) {
            bool allowed = IAccessGatePlugin(gates[i]).canTag(address(this), _tagger, _rawInput, _action);
            if (!allowed) revert AccessGateDenied(gates[i], _tagger);
        }

        // Before hooks (revert propagates)
        address[] storage beforeArr = $.beforePlugins;
        for (uint256 i; i < beforeArr.length; ++i) {
            IBeforeActionPlugin(beforeArr[i]).beforeAction(address(this), _tagger, _rawInput, _action);
        }
    }

    /// @dev Returns per-plugin fee array and total. Skipped for REMOVE actions.
    function computePluginFees(
        ETSChannelPluginStorage.PluginData storage $,
        IETS.TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        IETS.TaggingAction _action
    ) internal view returns (uint256[] memory fees, uint256 total) {
        if (!$.pluginsEnabled || _action == IETS.TaggingAction.REMOVE) {
            return (new uint256[](0), 0);
        }

        address[] storage feeArr = $.feePlugins;
        fees = new uint256[](feeArr.length);
        for (uint256 i; i < feeArr.length; ++i) {
            fees[i] = IFeePlugin(feeArr[i]).computeAdditionalFee(address(this), _tagger, _rawInput, _action);
            total += fees[i];
        }
    }

    /// @dev Returns total plugin fee without allocating a per-plugin array.
    /// Used by the public `computeTaggingFee` view to avoid unnecessary allocation.
    function computePluginFeeTotal(
        ETSChannelPluginStorage.PluginData storage $,
        IETS.TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        IETS.TaggingAction _action
    ) internal view returns (uint256 total) {
        if (!$.pluginsEnabled || _action == IETS.TaggingAction.REMOVE) {
            return 0;
        }

        address[] storage feeArr = $.feePlugins;
        for (uint256 i; i < feeArr.length; ++i) {
            total += IFeePlugin(feeArr[i]).computeAdditionalFee(address(this), _tagger, _rawInput, _action);
        }
    }

    /// @dev Forwards precomputed fees to each fee plugin via `collectFee`.
    function distributePluginFees(
        ETSChannelPluginStorage.PluginData storage $,
        IETS.TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        IETS.TaggingAction _action,
        uint256[] memory _fees
    ) internal {
        if (_fees.length == 0) return;

        address[] storage feeArr = $.feePlugins;
        for (uint256 i; i < feeArr.length; ++i) {
            if (_fees[i] > 0) {
                IFeePlugin(feeArr[i]).collectFee{ value: _fees[i] }(address(this), _tagger, _rawInput, _action);
            }
        }
    }

    /// @dev Calls after-action hooks. Failures are caught and emitted as
    /// `AfterActionPluginFailed` events — they never revert the tagging tx.
    function dispatchAfterHooks(
        ETSChannelPluginStorage.PluginData storage $,
        IETS.TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        IETS.TaggingAction _action
    ) internal {
        if (!$.pluginsEnabled) return;

        address[] storage afterArr = $.afterPlugins;
        for (uint256 i; i < afterArr.length; ++i) {
            // solhint-disable-next-line no-empty-blocks
            try IAfterActionPlugin(afterArr[i]).afterAction(address(this), _tagger, _rawInput, _action) {} catch (
                bytes memory reason
            ) {
                emit AfterActionPluginFailed(afterArr[i], reason);
            }
        }
    }

    // ============ HELPERS ============

    /// @dev Maps a HookType enum value to its corresponding ERC-165 interface ID.
    /// Reverts on unrecognized values to prevent silent misclassification.
    function getInterfaceForHookType(IETSChannel.HookType hookType) internal pure returns (bytes4) {
        if (hookType == IETSChannel.HookType.ACCESS_GATE) return type(IAccessGatePlugin).interfaceId;
        if (hookType == IETSChannel.HookType.FEE) return type(IFeePlugin).interfaceId;
        if (hookType == IETSChannel.HookType.BEFORE) return type(IBeforeActionPlugin).interfaceId;
        if (hookType == IETSChannel.HookType.AFTER) return type(IAfterActionPlugin).interfaceId;
        revert InvalidHookType(uint8(hookType));
    }

    /// @dev Returns the storage array for the given hook type.
    /// Reverts on unrecognized values to prevent silent misclassification.
    function getPluginArray(
        ETSChannelPluginStorage.PluginData storage $,
        IETSChannel.HookType hookType
    ) internal view returns (address[] storage) {
        if (hookType == IETSChannel.HookType.ACCESS_GATE) return $.accessGates;
        if (hookType == IETSChannel.HookType.FEE) return $.feePlugins;
        if (hookType == IETSChannel.HookType.BEFORE) return $.beforePlugins;
        if (hookType == IETSChannel.HookType.AFTER) return $.afterPlugins;
        revert InvalidHookType(uint8(hookType));
    }

    /**
     * @dev Validates that newOrder contains the same plugins as arr, with no duplicates.
     * O(n²) is acceptable for small arrays (≤10 plugins per hook type).
     */
    function validateReorder(
        ETSChannelPluginStorage.PluginData storage $,
        address[] storage arr,
        address[] calldata newOrder
    ) internal view {
        for (uint256 i; i < newOrder.length; ++i) {
            if (!$.installed[newOrder[i]]) revert PluginNotInstalled(newOrder[i]);
            _checkNoDuplicate(newOrder, i);
            if (!_isInArray(arr, newOrder[i])) revert PluginNotInstalled(newOrder[i]);
        }
    }

    /// @dev Reverts if newOrder[index] appears earlier in newOrder.
    function _checkNoDuplicate(address[] calldata newOrder, uint256 index) private pure {
        for (uint256 j; j < index; ++j) {
            if (newOrder[j] == newOrder[index]) revert DuplicateInReorder();
        }
    }

    /// @dev Returns true if `target` is present in `arr`.
    function _isInArray(address[] storage arr, address target) private view returns (bool) {
        for (uint256 k; k < arr.length; ++k) {
            if (arr[k] == target) return true;
        }
        return false;
    }
}
