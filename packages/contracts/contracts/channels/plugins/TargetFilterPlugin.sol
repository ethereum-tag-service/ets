// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IBeforeActionPlugin } from "../interfaces/IBeforeActionPlugin.sol";
import { IETSChannelPlugin } from "../interfaces/IETSChannelPlugin.sol";
import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

/**
 * @title TargetFilterPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Opt-in before-action plugin that restricts target URIs by prefix matching.
 *
 * @dev Singleton contract deployed once per chain, shared by all channels.
 * Per-channel configuration is stored in mappings keyed by channel address.
 *
 * Default (uninitialized): no prefixes = wide open (all targets pass).
 * Comparison is case-sensitive (URIs are case-sensitive for paths).
 */
contract TargetFilterPlugin is ERC165, IBeforeActionPlugin {
    uint256 public constant MAX_PREFIXES = 20;

    mapping(address => string[]) internal _channelPrefixes;

    // ============ EVENTS ============

    event PrefixesUpdated(address indexed channel, uint256 count);

    // ============ ERRORS ============

    error CallerNotChannelOwner();
    error EmptyPrefix();
    error TooManyPrefixes(uint256 count, uint256 max);
    error TargetNotAllowed(string targetURI);

    // ============ MODIFIERS ============

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    // ============ BEFORE ACTION ============

    /// @notice Enforces target URI prefix rules for the given channel.
    /// @dev REMOVE actions skip filtering to allow removal of tags on retroactively filtered targets.
    function beforeAction(
        address _channel,
        address,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view override {
        // REMOVE actions skip filtering (allow removal on retroactively filtered targets)
        if (_action == IETS.TaggingAction.REMOVE) return;

        string[] storage prefixes = _channelPrefixes[_channel];
        uint256 prefixCount = prefixes.length;

        // No prefixes = wide open
        if (prefixCount == 0) return;

        for (uint256 i; i < prefixCount; ++i) {
            if (_startsWith(_rawInput.targetURI, prefixes[i])) return;
        }

        revert TargetNotAllowed(_rawInput.targetURI);
    }

    // ============ ADMIN FUNCTIONS ============

    function setPrefixes(address _channel, string[] calldata _prefixes) external onlyChannelOwner(_channel) {
        if (_prefixes.length > MAX_PREFIXES) revert TooManyPrefixes(_prefixes.length, MAX_PREFIXES);

        delete _channelPrefixes[_channel];
        for (uint256 i; i < _prefixes.length; ++i) {
            if (bytes(_prefixes[i]).length == 0) revert EmptyPrefix();
            _channelPrefixes[_channel].push(_prefixes[i]);
        }

        emit PrefixesUpdated(_channel, _prefixes.length);
    }

    // ============ VIEW HELPERS ============

    function getPrefixes(address _channel) external view returns (string[] memory) {
        return _channelPrefixes[_channel];
    }

    function getPrefixCount(address _channel) external view returns (uint256) {
        return _channelPrefixes[_channel].length;
    }

    // ============ PLUGIN METADATA ============

    function pluginName() external pure override returns (string memory) {
        return "TargetFilterPlugin";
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

    // ============ INTERNAL ============

    function _startsWith(string memory _str, string memory _prefix) internal pure returns (bool) {
        bytes memory strBytes = bytes(_str);
        bytes memory prefixBytes = bytes(_prefix);

        if (prefixBytes.length > strBytes.length) return false;

        for (uint256 i; i < prefixBytes.length; ++i) {
            if (strBytes[i] != prefixBytes[i]) return false;
        }

        return true;
    }
}
