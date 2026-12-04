// SPDX-License-Identifier: MIT

/**
 * @title IAfterActionPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Interface for plugins that execute logic after a tagging action is processed.
 *
 * @dev After-action plugins are state-changing calls. The channel wraps these in try/catch —
 * a broken after-plugin cannot block tagging (silent fail). Runs after ETS Core has
 * processed the tagging record. Channel implementations should emit a diagnostic event
 * when afterAction reverts so that off-chain monitoring can detect broken plugins.
 * Channel implementations should call this within a reentrancy guard.
 */

pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IETSChannelPlugin } from "./IETSChannelPlugin.sol";

interface IAfterActionPlugin is IETSChannelPlugin {
    /**
     * @notice Executes post-action logic after ETS Core has processed the tagging record.
     *
     * @dev May modify state. The channel wraps this call in try/catch, so a revert here
     * will not block the tagging action — the failure is silently caught. Use this for
     * non-critical side effects like analytics, notifications, or secondary indexing.
     *
     * @param _channel The channel proxy address dispatching this hook (always msg.sender
     *        from the plugin's perspective).
     * @param _tagger The address performing the tagging action.
     * @param _rawInput The raw tagging input (target URI, tag strings, record type).
     * @param _action The tagging action being performed (APPEND, REPLACE, or REMOVE).
     */
    function afterAction(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external;
}
