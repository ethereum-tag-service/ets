// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

interface ISwapRouter02 {
    struct ExactOutputParams {
        bytes path;
        address recipient;
        uint256 amountOut;
        uint256 amountInMaximum;
    }

    function exactOutput(ExactOutputParams calldata params) external payable returns (uint256 amountIn);
}
