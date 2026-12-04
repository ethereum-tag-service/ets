export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const DEFAULT_DEADLINE_SECONDS = 900;
export const DEFAULT_FINALITY_TIMEOUT_MS = 8 * 60 * 1000;
export const DEFAULT_POLL_MS = 5000;

export const USDC_TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;
