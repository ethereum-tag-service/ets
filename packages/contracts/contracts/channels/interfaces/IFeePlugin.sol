// SPDX-License-Identifier: MIT

/**
 * @title IFeePlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Interface for fee plugins that add channel-specific fees on top of the ETS base fee.
 *
 * @dev Uses a two-function pattern: computeAdditionalFee (view, for frontend estimation) and
 * collectFee (payable, receives ETH). Fee plugins are skipped for REMOVE actions — no fees
 * on removal is a protocol rule enforced by the channel dispatch, not by this interface.
 * Both functions are called within the same transaction by the channel dispatch, so state
 * reads will be consistent across compute and collect calls.
 */

pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IETSChannelPlugin } from "./IETSChannelPlugin.sol";

interface IFeePlugin is IETSChannelPlugin {
    /**
     * @notice Computes the additional fee required for the given tagging action.
     *
     * @dev Called via staticcall. Must be deterministic within the same transaction context —
     * the channel will call collectFee with exactly the value returned here for identical
     * inputs. Implementers must ensure that computeAdditionalFee and collectFee agree on the
     * fee amount for the same inputs. Not called for REMOVE actions (filtered by channel).
     *
     * @param _channel The channel proxy address dispatching this hook (always msg.sender
     *        from the plugin's perspective).
     * @param _tagger The address performing the tagging action.
     * @param _rawInput The raw tagging input (target URI, tag strings, record type).
     * @param _action The tagging action being performed (APPEND or REPLACE; REMOVE actions
     *        are filtered by the channel and never reach this function).
     * @return _additionalFee The additional fee amount in wei.
     */
    function computeAdditionalFee(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view returns (uint256 _additionalFee);

    /**
     * @notice Collects the additional fee for the given tagging action.
     *
     * @dev Called with msg.value equal to the amount returned by computeAdditionalFee for
     * identical inputs. The channel forwards exactly that amount of ETH. Implementers may
     * assume this invariant — msg.value is guaranteed to match computeAdditionalFee output
     * for identical inputs within the same transaction. Not called for REMOVE actions
     * (filtered by channel).
     *
     * @param _channel The channel proxy address dispatching this hook (always msg.sender
     *        from the plugin's perspective).
     * @param _tagger The address performing the tagging action.
     * @param _rawInput The raw tagging input (target URI, tag strings, record type).
     * @param _action The tagging action being performed (APPEND or REPLACE; REMOVE actions
     *        are filtered by the channel and never reach this function).
     */
    function collectFee(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external payable;
}
