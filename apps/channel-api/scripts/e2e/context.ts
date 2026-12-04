import { http, createPublicClient, createWalletClient } from "viem";
import { baseSepolia } from "viem/chains";
import type { Accounts, Config, E2EReport } from "./types.ts";

export function createContext(config: Config, accounts: Accounts, report: E2EReport) {
  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(config.rpcUrl),
  });
  const routerWallet = createWalletClient({
    account: accounts.routerSubmitter,
    chain: baseSepolia,
    transport: http(config.rpcUrl),
  });

  return {
    accounts,
    config,
    publicClient,
    report,
    routerWallet,
  };
}

export type E2EContext = ReturnType<typeof createContext>;
