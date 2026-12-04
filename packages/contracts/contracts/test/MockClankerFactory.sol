// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IClanker } from "../interfaces/IClanker.sol";

contract MockClankerFactory is IClanker {
    // Store config as ABI-encoded bytes to avoid Solidity "copy to storage" limitation
    // with nested dynamic arrays (ExtensionConfig[])
    bytes private lastDeploymentConfigEncoded;

    bytes public lastPoolData;
    bytes public lastLockerData;
    bytes public lastMevModuleData;
    address public lastTokenAddress;
    address public lastCaller;
    uint256 public lastMsgValue;

    bool public shouldRevert;
    bool public returnZero;
    bool public collisionMode;
    address public collisionAddress;
    address public overrideTokenAddress;

    address public reentrantTarget;
    bytes public reentrantCalldata;
    uint256 public reentrantValue;

    function setShouldRevert(bool _shouldRevert) external {
        shouldRevert = _shouldRevert;
    }

    function setReturnZero(bool _returnZero) external {
        returnZero = _returnZero;
    }

    function setCollisionMode(bool _collisionMode) external {
        collisionMode = _collisionMode;
    }

    function setCollisionAddress(address _collisionAddress) external {
        collisionAddress = _collisionAddress;
    }

    function setOverrideTokenAddress(address _overrideTokenAddress) external {
        overrideTokenAddress = _overrideTokenAddress;
    }

    function setReentrantCall(address _target, bytes calldata _calldata, uint256 _value) external {
        reentrantTarget = _target;
        reentrantCalldata = _calldata;
        reentrantValue = _value;
    }

    function clearReentrantCall() external {
        reentrantTarget = address(0);
        delete reentrantCalldata;
        reentrantValue = 0;
    }

    function getLastDeploymentConfig() external view returns (DeploymentConfig memory) {
        return abi.decode(lastDeploymentConfigEncoded, (DeploymentConfig));
    }

    function computeTokenAddress(DeploymentConfig memory deploymentConfig) public view returns (address) {
        bytes32 hash =
            keccak256(
                abi.encode(
                    address(this),
                    deploymentConfig.tokenConfig.salt,
                    deploymentConfig.tokenConfig.tokenAdmin,
                    deploymentConfig.tokenConfig.name,
                    deploymentConfig.tokenConfig.symbol,
                    deploymentConfig.tokenConfig.context,
                    deploymentConfig.tokenConfig.originatingChainId
                )
            );
        return address(uint160(uint256(hash)));
    }

    function deployToken(DeploymentConfig memory deploymentConfig) external payable override returns (address tokenAddress) {
        lastCaller = msg.sender;
        lastMsgValue = msg.value;

        // solhint-disable-next-line gas-custom-errors
        if (shouldRevert) revert("MockClankerFactory: revert mode");

        _validateRewardBps(deploymentConfig.lockerConfig.rewardBps);

        lastDeploymentConfigEncoded = abi.encode(deploymentConfig);
        lastPoolData = deploymentConfig.poolConfig.poolData;
        lastLockerData = deploymentConfig.lockerConfig.lockerData;
        lastMevModuleData = deploymentConfig.mevModuleConfig.mevModuleData;

        if (returnZero) {
            tokenAddress = address(0);
        } else if (collisionMode) {
            tokenAddress = _collisionAddress(deploymentConfig);
        } else if (overrideTokenAddress != address(0)) {
            tokenAddress = overrideTokenAddress;
            overrideTokenAddress = address(0);
        } else {
            tokenAddress = computeTokenAddress(deploymentConfig);
        }

        lastTokenAddress = tokenAddress;

        if (reentrantTarget != address(0)) {
            (bool success, ) = reentrantTarget.call{ value: reentrantValue }(reentrantCalldata);
            // solhint-disable-next-line gas-custom-errors
            require(success, "MockClankerFactory: reentrant call failed");
        }

        // Note: TokenCreated event emission skipped — Solidity stack limit (16 local vars)
        // prevents emitting an event with 16 parameters. Contract tests validate via
        // lastDeploymentConfig and lastTokenAddress instead of event parsing.

        return tokenAddress;
    }

    function _collisionAddress(DeploymentConfig memory deploymentConfig) internal returns (address) {
        if (collisionAddress == address(0)) {
            collisionAddress = computeTokenAddress(deploymentConfig);
        }
        return collisionAddress;
    }

    function _validateRewardBps(uint16[] memory rewardBps) internal pure {
        uint256 sum = 0;
        for (uint256 i = 0; i < rewardBps.length; ++i) {
            sum += rewardBps[i];
        }
        // solhint-disable-next-line gas-custom-errors
        require(sum == 10000, "MockClankerFactory: invalid reward bps");
    }

    function _extensionsSupply(ExtensionConfig[] memory extensionConfigs) internal pure returns (uint256) {
        uint256 supply = 0;
        for (uint256 i = 0; i < extensionConfigs.length; ++i) {
            supply += extensionConfigs[i].extensionBps;
        }
        return supply;
    }

    function _extensionsList(ExtensionConfig[] memory extensionConfigs) internal pure returns (address[] memory) {
        address[] memory extensions = new address[](extensionConfigs.length);
        for (uint256 i = 0; i < extensionConfigs.length; ++i) {
            extensions[i] = extensionConfigs[i].extension;
        }
        return extensions;
    }

    function _derivePoolId(PoolConfig memory poolConfig) internal pure returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    poolConfig.hook,
                    poolConfig.pairedToken,
                    poolConfig.tickIfToken0IsClanker,
                    poolConfig.tickSpacing,
                    poolConfig.poolData
                )
            );
    }
}
