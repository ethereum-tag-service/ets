// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

interface IUSDCWithAuthorization {
    function approve(address spender, uint256 value) external returns (bool);

    function balanceOf(address account) external view returns (uint256);

    function transferWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes calldata signature
    ) external;

    function transfer(address to, uint256 value) external returns (bool);

    function authorizationState(address authorizer, bytes32 nonce) external view returns (bool);
}
