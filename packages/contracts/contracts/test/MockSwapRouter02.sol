// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { ISwapRouter02 } from "../interfaces/ISwapRouter02.sol";

interface IERC20Like {
    function transfer(address to, uint256 value) external returns (bool);

    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

contract MockSwapRouter02 is ISwapRouter02 {
    event ExactOutputCalled(bytes path, address recipient, uint256 amountOut, uint256 amountInMaximum, uint256 amountIn);

    uint256 public nextAmountIn;
    bool public shouldRevert;
    address public usdc;
    address public weth;

    function configureTokens(address usdcAddress, address wethAddress) external {
        usdc = usdcAddress;
        weth = wethAddress;
    }

    function setNextAmountIn(uint256 amountIn) external {
        nextAmountIn = amountIn;
    }

    function setShouldRevert(bool enabled) external {
        shouldRevert = enabled;
    }

    function exactOutput(ExactOutputParams calldata params) external payable returns (uint256 amountIn) {
        if (shouldRevert) revert("MockSwapRouter02: revert");

        amountIn = nextAmountIn == 0 ? params.amountInMaximum : nextAmountIn;
        uint256 debitedAmount = amountIn > params.amountInMaximum ? params.amountInMaximum : amountIn;
        if (usdc != address(0) && debitedAmount > 0) {
            IERC20Like(usdc).transferFrom(msg.sender, address(this), debitedAmount);
        }
        if (weth != address(0) && params.amountOut > 0) {
            IERC20Like(weth).transfer(params.recipient, params.amountOut);
        }

        emit ExactOutputCalled(params.path, params.recipient, params.amountOut, params.amountInMaximum, amountIn);
        return amountIn;
    }
}
