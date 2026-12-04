// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IAccessGatePlugin } from "../interfaces/IAccessGatePlugin.sol";
import { IETSChannelPlugin } from "../interfaces/IETSChannelPlugin.sol";
import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

/**
 * @title TaggerGatePlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Default access gate plugin supporting allowlist/blocklist modes per channel.
 *
 * @dev Singleton contract deployed once per chain, shared by all channels.
 * Per-channel configuration is stored in mappings keyed by channel address.
 *
 * Default (uninitialized): ALLOWLIST mode with empty list = wide open (everyone allowed).
 * Mode switching reuses the same listed set — no automatic clearing.
 */
contract TaggerGatePlugin is ERC165, IAccessGatePlugin {
    enum Mode {
        ALLOWLIST,
        BLOCKLIST
    }

    struct ChannelGateConfig {
        Mode mode;
    }

    mapping(address => ChannelGateConfig) public channelConfig;
    mapping(address => mapping(address => bool)) public listed;
    mapping(address => uint256) public listedCount;

    // ============ EVENTS ============

    event ModeChanged(address indexed channel, Mode mode);
    event TaggerListUpdated(address indexed channel, address indexed tagger, bool isListed);
    event TaggerListBatchUpdated(address indexed channel, uint256 count);

    // ============ ERRORS ============

    error CallerNotChannelOwner();
    error ArrayLengthMismatch();

    // ============ MODIFIERS ============

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    // ============ ACCESS GATE ============

    function canTag(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) external view override returns (bool _allowed) {
        ChannelGateConfig storage config = channelConfig[_channel];

        if (config.mode == Mode.ALLOWLIST) {
            // ALLOWLIST with no entries = wide open
            if (listedCount[_channel] == 0) return true;
            return listed[_channel][_tagger];
        } else {
            // BLOCKLIST: deny listed, allow everyone else
            return !listed[_channel][_tagger];
        }
    }

    // ============ ADMIN FUNCTIONS ============

    function setMode(address _channel, Mode _mode) external onlyChannelOwner(_channel) {
        channelConfig[_channel].mode = _mode;
        emit ModeChanged(_channel, _mode);
    }

    function setListed(address _channel, address _tagger, bool _isListed) external onlyChannelOwner(_channel) {
        _setListed(_channel, _tagger, _isListed);
        emit TaggerListUpdated(_channel, _tagger, _isListed);
    }

    function setListedBatch(
        address _channel,
        address[] calldata _taggers,
        bool[] calldata _isListed
    ) external onlyChannelOwner(_channel) {
        if (_taggers.length != _isListed.length) revert ArrayLengthMismatch();
        for (uint256 i; i < _taggers.length; ++i) {
            _setListed(_channel, _taggers[i], _isListed[i]);
        }
        emit TaggerListBatchUpdated(_channel, _taggers.length);
    }

    // ============ VIEW HELPERS ============

    function getMode(address _channel) external view returns (Mode) {
        return channelConfig[_channel].mode;
    }

    function isListed(address _channel, address _tagger) external view returns (bool) {
        return listed[_channel][_tagger];
    }

    function getListedCount(address _channel) external view returns (uint256) {
        return listedCount[_channel];
    }

    // ============ PLUGIN METADATA ============

    function pluginName() external pure override returns (string memory) {
        return "TaggerGatePlugin";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "0.0.1";
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IAccessGatePlugin).interfaceId ||
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }

    // ============ INTERNAL ============

    function _setListed(address _channel, address _tagger, bool _isListed) internal {
        bool currentlyListed = listed[_channel][_tagger];
        if (currentlyListed == _isListed) return; // idempotent

        listed[_channel][_tagger] = _isListed;
        if (_isListed) {
            ++listedCount[_channel];
        } else {
            --listedCount[_channel];
        }
    }
}
