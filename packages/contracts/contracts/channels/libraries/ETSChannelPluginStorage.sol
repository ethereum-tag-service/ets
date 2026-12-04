// SPDX-License-Identifier: MIT

/**
 * @title ETSChannelPluginStorage
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice ERC-7201 namespaced storage library for ETS channel plugin data.
 *
 * @dev Uses ERC-7201 (Namespaced Storage Layout) to place plugin data at a
 * deterministic slot far from ETSChannel's sequential storage. This prevents
 * collisions in beacon proxy upgrades where all channel instances share one
 * implementation contract.
 *
 * The PluginData struct is append-only: new fields MUST be added after the last
 * existing field. Existing fields MUST NOT be reordered, removed, or have their
 * types changed. Mappings and dynamic arrays are safe to append since they use
 * separate storage slots via keccak256.
 *
 * No reserved __gap is needed inside the struct because ERC-7201 storage is
 * isolated and cannot collide with other contracts' sequential storage.
 *
 * Implemented manually because OpenZeppelin 4.9.6 does not support ERC-7201;
 * forward-compatible with OZ 5.x which adds native support.
 */

pragma solidity ^0.8.10;

library ETSChannelPluginStorage {
    /// @custom:storage-location erc7201:ets.channel.plugins
    struct PluginData {
        address[] accessGates;
        address[] feePlugins;
        address[] beforePlugins;
        address[] afterPlugins;
        mapping(address => bool) installed;
        mapping(address => bytes32) pluginConfig;
        bool pluginsEnabled;
    }

    // keccak256(abi.encode(uint256(keccak256("ets.channel.plugins")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant STORAGE_SLOT = 0x36193584a6ea2f407ddf4519093c5ced823be733e46c9a67d03d857099e7c900;

    function layout() internal pure returns (PluginData storage $) {
        // solhint-disable-next-line no-inline-assembly
        assembly {
            $.slot := STORAGE_SLOT
        }
    }
}
