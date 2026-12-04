// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IBeforeActionPlugin } from "../interfaces/IBeforeActionPlugin.sol";
import { IETSChannelPlugin } from "../interfaces/IETSChannelPlugin.sol";
import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import { StringHelpers } from "../../helpers/StringHelpers.sol";

/**
 * @title TagFilterPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Opt-in before-action plugin supporting blocklist/allowlist modes for tag strings.
 *
 * @dev Singleton contract deployed once per chain, shared by all channels.
 * Per-channel configuration is stored in mappings keyed by channel address.
 *
 * Default (uninitialized): ALLOWLIST mode with empty list = wide open (all tags pass).
 * Normalization uses __lower() (lowercase only, keeps #) matching ETS core exactly.
 */
contract TagFilterPlugin is ERC165, IBeforeActionPlugin, StringHelpers {
    enum Mode {
        ALLOWLIST,
        BLOCKLIST
    }

    mapping(address => Mode) public channelMode;
    mapping(address => mapping(bytes32 => bool)) public tagListed;
    mapping(address => uint256) public tagListedCount;

    // ============ EVENTS ============

    event ModeChanged(address indexed channel, Mode mode);
    event TagListUpdated(address indexed channel, string tag, bool isListed);
    event TagListBatchUpdated(address indexed channel, uint256 count);

    // ============ ERRORS ============

    error CallerNotChannelOwner();
    error ArrayLengthMismatch();
    error TagNotAllowed(string tag);
    error TagBlocked(string tag);

    // ============ MODIFIERS ============

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    // ============ BEFORE ACTION ============

    /// @notice Enforces tag allowlist/blocklist rules for the given channel.
    /// @dev REMOVE actions skip filtering to allow removal of retroactively blocked tags.
    function beforeAction(
        address _channel,
        address,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view override {
        // REMOVE actions skip filtering (allow removal of retroactively blocked tags)
        if (_action == IETS.TaggingAction.REMOVE) return;

        Mode mode = channelMode[_channel];
        uint256 count = tagListedCount[_channel];

        // ALLOWLIST with no entries = wide open
        if (mode == Mode.ALLOWLIST && count == 0) return;

        for (uint256 i; i < _rawInput.tagStrings.length; ++i) {
            bytes32 hash = keccak256(bytes(__lower(_rawInput.tagStrings[i])));

            if (mode == Mode.ALLOWLIST) {
                if (!tagListed[_channel][hash]) revert TagNotAllowed(_rawInput.tagStrings[i]);
            } else {
                if (tagListed[_channel][hash]) revert TagBlocked(_rawInput.tagStrings[i]);
            }
        }
    }

    // ============ ADMIN FUNCTIONS ============

    function setMode(address _channel, Mode _mode) external onlyChannelOwner(_channel) {
        channelMode[_channel] = _mode;
        emit ModeChanged(_channel, _mode);
    }

    function setTagListed(address _channel, string calldata _tag, bool _isListed) external onlyChannelOwner(_channel) {
        _setTagListed(_channel, _tag, _isListed);
        emit TagListUpdated(_channel, _tag, _isListed);
    }

    function setTagListedBatch(
        address _channel,
        string[] calldata _tags,
        bool[] calldata _isListed
    ) external onlyChannelOwner(_channel) {
        if (_tags.length != _isListed.length) revert ArrayLengthMismatch();
        for (uint256 i; i < _tags.length; ++i) {
            _setTagListed(_channel, _tags[i], _isListed[i]);
        }
        emit TagListBatchUpdated(_channel, _tags.length);
    }

    // ============ VIEW HELPERS ============

    function getMode(address _channel) external view returns (Mode) {
        return channelMode[_channel];
    }

    function isTagListed(address _channel, string calldata _tag) external view returns (bool) {
        bytes32 hash = keccak256(bytes(__lower(_tag)));
        return tagListed[_channel][hash];
    }

    function getTagListedCount(address _channel) external view returns (uint256) {
        return tagListedCount[_channel];
    }

    // ============ PLUGIN METADATA ============

    function pluginName() external pure override returns (string memory) {
        return "TagFilterPlugin";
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

    function _setTagListed(address _channel, string calldata _tag, bool _isListed) internal {
        bytes32 hash = keccak256(bytes(__lower(_tag)));
        bool currentlyListed = tagListed[_channel][hash];
        if (currentlyListed == _isListed) return; // idempotent

        tagListed[_channel][hash] = _isListed;
        if (_isListed) {
            ++tagListedCount[_channel];
        } else {
            --tagListedCount[_channel];
        }
    }
}
