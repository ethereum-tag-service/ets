// SPDX-License-Identifier: MIT

/**
 * @title IBeforeActionPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Interface for plugins that execute logic before a tagging action is processed.
 *
 * @dev Before-action plugins are state-changing calls (not staticcall). They may revert —
 * this is intentional for use cases like content filtering and rate limiting. Runs after
 * access gates pass but before fee collection. Channel implementations should call this
 * within a reentrancy guard. Plugin implementations must not call back into the channel.
 */

pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IETSChannelPlugin } from "./IETSChannelPlugin.sol";

interface IBeforeActionPlugin is IETSChannelPlugin {
    /**
     * @notice Executes pre-action logic before ETS Core processes the tagging record.
     *
     * @dev May modify state and may revert to block the tagging action. The channel calls
     * this after access gates have passed but before fee collection. A revert here prevents
     * the entire tagging action from proceeding.
     *
     * @param _channel The channel proxy address dispatching this hook (always msg.sender
     *        from the plugin's perspective).
     * @param _tagger The address performing the tagging action.
     * @param _rawInput The raw tagging input (target URI, tag strings, record type).
     * @param _action The tagging action being performed (APPEND, REPLACE, or REMOVE).
     */
    function beforeAction(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external;
}
