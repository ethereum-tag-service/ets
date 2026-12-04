export type ChainType = "l1" | "op";

export interface ChainDefinition {
  chainId: number;
  name: string;
  chainType: ChainType;
  blockExplorer?: string;
}

export const CHAINS = {
  localhost: {
    chainId: 31337,
    name: "Localhost",
    chainType: "l1",
  },
  baseSepolia: {
    chainId: 84532,
    name: "Base Sepolia",
    chainType: "op",
    blockExplorer: "https://sepolia.basescan.org",
  },
  base: {
    chainId: 8453,
    name: "Base",
    chainType: "op",
    blockExplorer: "https://basescan.org",
  },
} as const satisfies Record<string, ChainDefinition>;

export type ChainName = keyof typeof CHAINS;
