// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { ETSChannelPluginStorage } from "../channels/libraries/ETSChannelPluginStorage.sol";

/**
 * @title ETSChannelPluginStorageTest
 * @notice Minimal test harness that exposes ETSChannelPluginStorage internals for testing.
 */
contract ETSChannelPluginStorageTest {
    /// @notice Recomputes the ERC-7201 storage slot on-chain to verify the hardcoded constant.
    function computeStorageSlot() external pure returns (bytes32) {
        return keccak256(abi.encode(uint256(keccak256("ets.channel.plugins")) - 1)) & ~bytes32(uint256(0xff));
    }

    /// @notice Returns the hardcoded storage slot constant from the library.
    function getStorageSlot() external pure returns (bytes32) {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        bytes32 slot;
        // solhint-disable-next-line no-inline-assembly
        assembly {
            slot := $.slot
        }
        return slot;
    }

    // ============ accessGates ============

    function addAccessGate(address gate) external {
        ETSChannelPluginStorage.layout().accessGates.push(gate);
    }

    function getAccessGates() external view returns (address[] memory) {
        return ETSChannelPluginStorage.layout().accessGates;
    }

    function getAccessGatesLength() external view returns (uint256) {
        return ETSChannelPluginStorage.layout().accessGates.length;
    }

    // ============ feePlugins ============

    function addFeePlugin(address plugin) external {
        ETSChannelPluginStorage.layout().feePlugins.push(plugin);
    }

    function getFeePlugins() external view returns (address[] memory) {
        return ETSChannelPluginStorage.layout().feePlugins;
    }

    function getFeePluginsLength() external view returns (uint256) {
        return ETSChannelPluginStorage.layout().feePlugins.length;
    }

    // ============ beforePlugins ============

    function addBeforePlugin(address plugin) external {
        ETSChannelPluginStorage.layout().beforePlugins.push(plugin);
    }

    function getBeforePlugins() external view returns (address[] memory) {
        return ETSChannelPluginStorage.layout().beforePlugins;
    }

    function getBeforePluginsLength() external view returns (uint256) {
        return ETSChannelPluginStorage.layout().beforePlugins.length;
    }

    // ============ afterPlugins ============

    function addAfterPlugin(address plugin) external {
        ETSChannelPluginStorage.layout().afterPlugins.push(plugin);
    }

    function getAfterPlugins() external view returns (address[] memory) {
        return ETSChannelPluginStorage.layout().afterPlugins;
    }

    function getAfterPluginsLength() external view returns (uint256) {
        return ETSChannelPluginStorage.layout().afterPlugins.length;
    }

    // ============ installed mapping ============

    function setInstalled(address plugin, bool value) external {
        ETSChannelPluginStorage.layout().installed[plugin] = value;
    }

    function isInstalled(address plugin) external view returns (bool) {
        return ETSChannelPluginStorage.layout().installed[plugin];
    }

    // ============ pluginConfig mapping ============

    function setPluginConfig(address plugin, bytes32 config) external {
        ETSChannelPluginStorage.layout().pluginConfig[plugin] = config;
    }

    function getPluginConfig(address plugin) external view returns (bytes32) {
        return ETSChannelPluginStorage.layout().pluginConfig[plugin];
    }

    // ============ pluginsEnabled ============

    function setPluginsEnabled(bool enabled) external {
        ETSChannelPluginStorage.layout().pluginsEnabled = enabled;
    }

    function getPluginsEnabled() external view returns (bool) {
        return ETSChannelPluginStorage.layout().pluginsEnabled;
    }
}
