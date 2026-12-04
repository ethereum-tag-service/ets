/**
 * HD Wallet Account Management for ETS
 *
 * Implements the role-based account strategy defined in KEY-MANAGEMENT-STRATEGY.md
 * All environments use the same derivation path positions for consistency.
 *
 * Position assignments:
 * - Positions 0-9: RESERVED for ETS operational roles
 *   - Position 0: ETSAdmin - Contract deployment + ongoing admin functions
 *   - Position 1: ETSPlatform - Platform operations, fee collection
 *   - Position 2: Retired (was ETSEventProcessor; processor removed in ets-ount.12)
 *   - Position 3: ETSClanker - Legacy TAG coin deployer (kept for tests/compatibility)
 *   - Positions 4-9: Reserved for future ETS operational roles
 * - Positions 10-12: Retired (was the EventProcessor wallet pool)
 * - Positions 13+: Test accounts (User1, User2, User3, User4, etc.)
 */

// Use 'any' for WalletClient type to avoid complex viem type issues
// In practice, these are viem WalletClient objects with account, chain, etc.
export interface ETSOperationalAccounts {
  ETSAdmin: any;
  ETSPlatform: any;
}

export interface ETSTestAccounts extends ETSOperationalAccounts {
  ETSClanker: any;
  // Reserved for future operational accounts (positions 4-9)
  ETSReserved4?: any;
  ETSReserved5?: any;
  ETSReserved6?: any;
  ETSReserved7?: any;
  ETSReserved8?: any;
  ETSReserved9?: any;
  // Test accounts (positions 13+)
  User1: any;
  User2: any;
  User3: any;
  User4: any;
}

// Backwards compatibility for existing callers.
export type ETSAccounts = ETSTestAccounts;

/**
 * Get operational ETS accounts from wallet clients
 * @param walletClients Array of wallet clients from viem.getWalletClients()
 * @returns Mapped operational accounts
 */
export function getOperationalAccounts(walletClients: any[]): ETSOperationalAccounts {
  if (walletClients.length < 2) {
    throw new Error("Insufficient wallet clients. Need at least 2 accounts for operational roles");
  }

  return {
    ETSAdmin: walletClients[0],
    ETSPlatform: walletClients[1],
  };
}

/**
 * Get full ETS accounts set from wallet clients (includes test accounts)
 * @param walletClients Array of wallet clients from viem.getWalletClients()
 * @returns Mapped accounts object with role-based naming
 */
export function getTestAccounts(walletClients: any[]): ETSTestAccounts {
  if (walletClients.length < 17) {
    throw new Error("Insufficient wallet clients. Need at least 17 accounts (13 reserved/retired + 4 test)");
  }

  return {
    // Active operational accounts (positions 0-1, 3; position 2 is retired)
    ETSAdmin: walletClients[0],
    ETSPlatform: walletClients[1],
    ETSClanker: walletClients[3],

    // Reserved operational slots (positions 4-9)
    // These are intentionally not included in the default return
    // to avoid breaking existing code. Uncomment as needed:
    // ETSReserved4: walletClients[4], // Future: ETSTreasury?
    // ETSReserved5: walletClients[5], // Future: ETSGovernance?
    // ETSReserved6: walletClients[6], // Future: ETSRelayerOperator?
    // ETSReserved7: walletClients[7], // Future: ETSUpgrader?
    // ETSReserved8: walletClients[8], // Future: ETSAuditor?
    // ETSReserved9: walletClients[9], // Future: ETSDataProvider?

    // Positions 10-12 are retired (former EventProcessor wallet pool).
    // Test accounts keep positions 13-16 so existing funded test wallets
    // stay stable across environments.
    User1: walletClients[13],
    User2: walletClients[14],
    User3: walletClients[15],
    User4: walletClients[16],
  };
}

/**
 * @deprecated Use getTestAccounts instead.
 */
export function getETSAccounts(walletClients: any[]): ETSTestAccounts {
  return getTestAccounts(walletClients);
}

/**
 * Get account position for a given role
 * @param role The role name
 * @returns The HD wallet position for that role
 */
export function getAccountPosition(role: keyof ETSTestAccounts): number {
  const positions: Record<keyof ETSTestAccounts, number> = {
    ETSAdmin: 0,
    ETSPlatform: 1,
    ETSClanker: 3,
    ETSReserved4: 4,
    ETSReserved5: 5,
    ETSReserved6: 6,
    ETSReserved7: 7,
    ETSReserved8: 8,
    ETSReserved9: 9,
    User1: 13,
    User2: 14,
    User3: 15,
    User4: 16,
  };

  return positions[role];
}

/**
 * Role descriptions for documentation
 */
export const ROLE_DESCRIPTIONS = {
  ETSAdmin: "Contract deployment and ongoing administration",
  ETSPlatform: "Platform operations and fee management",
  ETSClanker: "Legacy TAG coin deployer (kept for tests/compatibility)",
  ETSReserved4: "Reserved for future operational role",
  ETSReserved5: "Reserved for future operational role",
  ETSReserved6: "Reserved for future operational role",
  ETSReserved7: "Reserved for future operational role",
  ETSReserved8: "Reserved for future operational role",
  ETSReserved9: "Reserved for future operational role",
  User1: "General purpose test account",
  User2: "General purpose test account",
  User3: "General purpose test account",
  User4: "General purpose test account",
} as const;

/**
 * Suggested future role assignments (for documentation purposes)
 *
 * Position 4: ETSTreasury - Treasury management and financial operations
 * Position 5: ETSGovernance - Governance proposal execution
 * Position 6: ETSRelayerOperator - Automated relayer operations
 * Position 7: ETSUpgrader - Contract upgrade operations
 * Position 8: ETSAuditor - Audit and compliance operations
 * Position 9: ETSDataProvider - External data provider operations
 */
