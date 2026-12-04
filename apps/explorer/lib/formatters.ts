/**
 * Formatting utilities for ETS Explorer
 */

/**
 * True when the display object carries a usable, non-whitespace title. Titles
 * come from the default-selected target-data observation (lib/observations.ts)
 * — a producer assertion, so callers that show it must keep its provenance
 * visible nearby.
 */
export function hasRealTitle(target: { title?: string | null }): boolean {
  return !!target.title?.trim();
}

/**
 * Best display label for a target: the selected observation's title when
 * present, otherwise the (truncated) target URI — the protocol's own
 * identifier for the target.
 */
export function targetLabel(target: { title?: string | null; targetURI?: string | null }, maxUriLen = 48): string {
  if (hasRealTitle(target)) return target.title!.trim();
  const uri = (target.targetURI ?? "").trim();
  if (!uri) return "untitled target";
  return uri.length > maxUriLen ? `${uri.slice(0, maxUriLen)}…` : uri;
}

/**
 * Human label for an attribution mode enum value ("IMPLICIT_SELF" → "Implicit Self").
 */
export function formatAttributionMode(mode?: string | null): string {
  if (!mode) return "Unknown";
  return mode
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Middle-truncate a long identifier (record id, hash, address) keeping the
 * head and tail: "0x1234…cdef".
 */
export function truncMid(s: string, head = 6, tail = 4): string {
  return s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;
}

/**
 * Format Ethereum address with ENS name or truncated address
 */
export function formatAddress(address: string, ensName?: string): string {
  if (ensName) return ensName;
  if (!address) return "";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/**
 * Format date to readable string
 */
export function formatDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Format relative time (e.g., "2 hours ago")
 */
export function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (minutes > 0) return `${minutes}m ago`;
  return "Just now";
}

/**
 * Format ETH value with appropriate decimals
 */
export function formatEth(value: number, _decimals = 4): string {
  if (value === 0) return "0 ETH";
  if (value < 0.0001) return "< 0.0001 ETH";
  if (value < 1) return `${value.toFixed(4)} ETH`;
  if (value < 100) return `${value.toFixed(3)} ETH`;
  if (value < 1000) return `${value.toFixed(2)} ETH`;
  return `${formatNumber(Math.floor(value))} ETH`;
}

const DECIMAL_WEI = /^\d+$/;

/**
 * The sum of decimal-wei amounts; null when any amount is unknown: null,
 * undefined, or not a non-negative decimal integer (`BigInt("")` would read
 * as 0 and `BigInt("1.5")` would throw).
 */
export function sumWei(...amounts: (string | null | undefined)[]): bigint | null {
  let wei = 0n;
  for (const a of amounts) {
    if (a == null || !DECIMAL_WEI.test(a)) return null;
    wei += BigInt(a);
  }
  return wei;
}

/**
 * Sum wei amounts and format as ETH at 5 decimals with trailing zeros trimmed
 * ("0.0003 ETH", "0 ETH", "< 0.00001 ETH"). A null/undefined amount is
 * unknown, not zero (records indexed before the fee fields existed carry
 * nulls), so any unknown input renders "—" (`sumWei`).
 */
export function formatWeiEth(...amounts: (string | null | undefined)[]): string {
  const wei = sumWei(...amounts);
  if (wei === null) return "—";
  const eth = Number(wei) / 1e18;
  if (eth === 0) return "0 ETH";
  if (eth < 0.00001) return "< 0.00001 ETH";
  return `${eth.toFixed(5).replace(/0+$/, "").replace(/\.$/, "")} ETH`;
}

/**
 * Format large numbers with commas
 */
export function formatNumber(num: number): string {
  return num.toLocaleString("en-US");
}

/**
 * Format market cap in readable format
 */
export function formatMarketCap(value: number): string {
  if (value < 1000) return formatEth(value);
  if (value < 1000000) return `${(value / 1000).toFixed(1)}K ETH`;
  return `${(value / 1000000).toFixed(2)}M ETH`;
}

/**
 * Format TAG coin price (very small numbers)
 */
export function formatPrice(value: number): string {
  if (value === 0) return "0 ETH";
  if (value < 0.000001) return "< 0.000001 ETH";

  // Use scientific notation for very small numbers
  if (value < 0.0001) {
    return `${value.toExponential(2)} ETH`;
  }

  // Otherwise show up to 6 decimals
  return `${value.toFixed(6).replace(/\.?0+$/, "")} ETH`;
}

/**
 * Format trading volume
 */
export function formatVolume(value: number): string {
  if (value < 0.01) return "< 0.01 ETH";
  return formatEth(value, 2);
}

/**
 * Format number of holders/users
 */
export function formatHolders(value: number): string {
  if (value < 1000) return value.toString();
  if (value < 1000000) return `${(value / 1000).toFixed(1)}K`;
  return `${(value / 1000000).toFixed(2)}M`;
}

/**
 * Format tags applied count
 */
export function formatTagsApplied(value: number): string {
  if (value === 0) return "Never used";
  if (value === 1) return "1 use";
  if (value < 1000) return `${value} uses`;
  if (value < 1000000) return `${(value / 1000).toFixed(1)}K uses`;
  return `${(value / 1000000).toFixed(2)}M uses`;
}

/**
 * Copy text to clipboard and return success
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    console.error("Failed to copy:", err);
    return false;
  }
}

/**
 * Get trading URL for a TAG coin (Clanker — chain-agnostic).
 */
export function getTradingUrl(coinAddress: string): string {
  return `https://clanker.world/clanker/${coinAddress}`;
}

/**
 * Format supply (always 1B for TAG coins)
 */
export function formatSupply(_value: number): string {
  return "1B"; // All TAG coins have 1 billion supply
}
