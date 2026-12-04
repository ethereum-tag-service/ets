// SPDX-License-Identifier: MIT

/**
 * @title ETS Channel Factory
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Factory contract for deploying upgradeable beacon proxy contract instances.
 * @dev see ETSChannelBeacon.sol & ETSChannel.sol
 */

/* solhint-disable immutable-vars-naming */
pragma solidity ^0.8.10;

import { IETS } from "./interfaces/IETS.sol";
import { IETSTarget } from "./interfaces/IETSTarget.sol";
import { IETSToken } from "./interfaces/IETSToken.sol";
import { IETSAccessControls } from "./interfaces/IETSAccessControls.sol";
import { IETSChannel } from "./channels/interfaces/IETSChannel.sol";
import { IChannelApiPolicy } from "./channels/interfaces/IChannelApiPolicy.sol";
import { IETSPluginDefaults } from "./channels/interfaces/IETSPluginDefaults.sol";
import { ETSChannelBeacon } from "./channels/ETSChannelBeacon.sol";
import { ETSChannel } from "./channels/ETSChannel.sol";
import { Context } from "@openzeppelin/contracts/utils/Context.sol";
import { BeaconProxy } from "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol";

contract ETSChannelFactory is Context {
    mapping(uint256 => address) private vaults;

    ETSChannelBeacon public immutable etsChannelBeacon;

    /// @dev ETS access controls contract.
    IETSAccessControls public immutable etsAccessControls;

    /// @dev Address and interface for ETS Core.
    IETS public immutable ets;

    /// @dev Address and interface for ETS Token
    IETSToken public immutable etsToken;

    /// @dev Address and interface for ETS Target.
    IETSTarget public immutable etsTarget;

    /// @dev Protocol default plugins registry. Set at construction; content mutable via the registry.
    IETSPluginDefaults public immutable pluginDefaults;

    /// @dev Singleton Channel API policy contract auto-installed on every new channel.
    IChannelApiPolicy public immutable channelApiPolicy;

    error ChannelApiPolicyCannotBeZero();

    // Modifiers

    modifier onlyValidName(string calldata _name) {
        if (etsAccessControls.isChannelByName(_name)) revert IETSAccessControls.ChannelNameExists(_name);
        bytes memory nameBytes = bytes(_name);
        if (nameBytes.length < 2) revert IETSAccessControls.ChannelNameTooShort(nameBytes.length);
        if (nameBytes.length > 32) revert IETSAccessControls.ChannelNameTooLong(nameBytes.length);
        _;
    }

    /// Public constants

    string public constant NAME = "ETS Channel Factory";

    constructor(
        address _etsChannelBeacon,
        IETSAccessControls _etsAccessControls,
        IETS _ets,
        IETSToken _etsToken,
        IETSTarget _etsTarget,
        IETSPluginDefaults _pluginDefaults,
        IChannelApiPolicy _channelApiPolicy
    ) {
        if (address(_channelApiPolicy) == address(0)) revert ChannelApiPolicyCannotBeZero();

        etsChannelBeacon = ETSChannelBeacon(_etsChannelBeacon);
        etsAccessControls = _etsAccessControls;
        ets = _ets;
        etsToken = _etsToken;
        etsTarget = _etsTarget;
        pluginDefaults = _pluginDefaults;
        channelApiPolicy = _channelApiPolicy;

        // Validate pluginDefaults interface at deploy time (fail fast)
        if (address(_pluginDefaults) != address(0)) {
            _pluginDefaults.getDefaults();
        }
    }

    function addChannel(string calldata _channelName) external onlyValidName(_channelName) returns (address channel) {
        if (!etsAccessControls.isChannelAdmin(_msgSender())) {
            if (etsAccessControls.isChannelByOwner(_msgSender()))
                revert IETSAccessControls.SenderOwnsChannel(_msgSender());
        }

        // Read default plugins (empty array if no defaults contract set)
        IETSChannel.DefaultPlugin[] memory defaults;
        if (address(pluginDefaults) != address(0)) {
            defaults = pluginDefaults.getDefaults();
        }

        BeaconProxy channelProxy = new BeaconProxy(
            address(etsChannelBeacon),
            abi.encodeWithSelector(
                ETSChannel(payable(address(0))).initialize.selector,
                _channelName,
                ets,
                etsToken,
                etsTarget,
                etsAccessControls,
                payable(_msgSender()),
                payable(_msgSender()),
                defaults,
                channelApiPolicy
            )
        );

        etsAccessControls.registerChannel(address(channelProxy), _channelName, _msgSender(), _msgSender());
        return address(channelProxy);
    }

    function getImplementation() public view returns (address) {
        return etsChannelBeacon.implementation();
    }

    function getBeacon() public view returns (address) {
        return address(etsChannelBeacon);
    }
}
