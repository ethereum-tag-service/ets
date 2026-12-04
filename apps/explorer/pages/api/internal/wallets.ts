/**
 * API Route: /api/internal/wallets
 *
 * Returns ETH balances for all ETS system wallets.
 */

import { type WalletsResponse, fetchWalletBalances } from "@/lib/status";
import type { NextApiRequest, NextApiResponse } from "next";

export default async function handler(req: NextApiRequest, res: NextApiResponse<WalletsResponse | { error: string }>) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    // Partial failures keep the wallet with an ERROR balance (fetchWalletBalances)
    const { wallets, errors } = await fetchWalletBalances();

    if (errors.length > 0) {
      console.warn("Some wallet balance fetches failed:", errors);
    }

    return res.status(200).json({
      wallets,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Failed to fetch wallet balances:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to fetch wallet balances",
    });
  }
}
