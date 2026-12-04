// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

/**
 * @title IERC20
 * @notice Minimal ERC-20 interface for subgraph indexing
 * @dev Contains only the Transfer event needed for tracking holder balances
 */
interface IERC20 {
    /**
     * @notice Emitted when tokens are transferred
     * @param from The address tokens are transferred from
     * @param to The address tokens are transferred to
     * @param value The amount of tokens transferred
     */
    event Transfer(address indexed from, address indexed to, uint256 value);
}
