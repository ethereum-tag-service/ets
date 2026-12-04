// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

/// @notice Minimal interface for a ClankerToken v4 (for metadata updates).
/// @dev Based on verified ClankerToken contracts on Base
/// @dev https://www.codeslaw.app/contracts/base/0x93834cb4df8fa42cc9339c6df96866ffa8e3fb07
interface IClankerToken {
    /**
     * @notice Update the token image URL.
     * @dev Only callable by tokenAdmin set during deployment
     * @param image_ New image URL
     */
    function updateImage(string calldata image_) external;

    /**
     * @notice Update the token metadata.
     * @dev Only callable by tokenAdmin set during deployment
     * @dev Metadata is typically JSON with description, socialMediaUrls, auditUrls
     * @param metadata_ New metadata string (typically JSON)
     */
    function updateMetadata(string calldata metadata_) external;

    /// @notice Emitted when image is updated
    event UpdateImage(string image);

    /// @notice Emitted when metadata is updated
    event UpdateMetadata(string metadata);
}
