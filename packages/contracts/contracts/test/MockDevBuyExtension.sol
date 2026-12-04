// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

contract MockDevBuyExtension {
    event DevBuyReceived(address sender, uint256 amount, bytes data);

    receive() external payable {
        emit DevBuyReceived(msg.sender, msg.value, "");
    }

    fallback() external payable {
        emit DevBuyReceived(msg.sender, msg.value, msg.data);
    }
}
