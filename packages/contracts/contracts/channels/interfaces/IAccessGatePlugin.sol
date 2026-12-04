// SPDX-License-Identifier: MIT

/**
 * @title IAccessGatePlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Interface for access gate plugins that control who can tag through a channel.
 *
 * @dev Access gates are called via staticcall — they must be view-only with no state changes.
 * Returning false causes the channel to revert the tagging action. Gates can differentiate
 * behavior by action type (e.g., allow REMOVE but block APPEND).
 */

pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IETSChannelPlugin } from "./IETSChannelPlugin.sol";

interface IAccessGatePlugin is IETSChannelPlugin {
    /**
     * @notice Determines whether the given tagger is allowed to perform the tagging action.
     *
     * @dev Called via staticcall by the channel. Must not modify state. Returning false
     * causes the channel to revert the tagging action.
     *
     * @param _channel The channel proxy address dispatching this hook (always msg.sender
     *        from the plugin's perspective).
     * @param _tagger The address attempting to tag.
     * @param _rawInput The raw tagging input (target URI, tag strings, record type).
     * @param _action The tagging action being performed (APPEND, REPLACE, or REMOVE).
     * @return _allowed True if the tagger is permitted to perform the action, false otherwise.
     */
    function canTag(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view returns (bool _allowed);
}
