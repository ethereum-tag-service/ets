// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETSChannel } from "../channels/interfaces/IETSChannel.sol";

contract MockMinterWallet {
    function mintTagCoin(address channel, uint256 tagId) external payable returns (address) {
        return IETSChannel(channel).mintTagCoin{ value: msg.value }(tagId);
    }
}
