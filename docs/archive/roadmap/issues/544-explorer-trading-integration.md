# Issue #544: Explorer UI Trading Integration

## Executive Summary
Integrate Zora Protocol V4 trading mechanics into the Graph and build Explorer UI to display real-time TAG coin trading activity.

**Created**: 2025-11-09
**Status**: RESEARCHED - Ready for implementation
**Estimated Time**: 6-9 hours
**Dependencies**: Working Temporal Processor, Base Sepolia subgraph

## Implementation Artifacts

### 1. Schema Additions for `apps/data-api/schema.graphql`

```graphql
# ============================================
# TAG COIN TRADING ENTITIES
# ============================================

type TagCoinTrade @entity {
  "Composite ID: txHash-logIndex"
  id: ID!

  "Reference to TAG being traded"
  tag: Tag!

  "Router/contract that initiated swap"
  sender: Bytes!

  "Original user who initiated swap"
  swapSender: Bytes!

  "Whether sender is trusted"
  isTrustedSwapSender: Boolean!

  "true = buying TAG, false = selling TAG"
  isCoinBuy: Boolean!

  "Amount of token0 swapped (negative = out, positive = in)"
  amount0: BigInt!

  "Amount of token1 swapped (negative = out, positive = in)"
  amount1: BigInt!

  "Trade volume in currency (ETH/ZORA)"
  volumeInCurrency: BigInt!

  "Pool price after swap (sqrtPriceX96)"
  priceAfterSwap: BigInt!

  "Human-readable price (calculated from sqrtPriceX96)"
  price: BigDecimal!

  "Block timestamp"
  timestamp: BigInt!

  "Block number"
  blockNumber: BigInt!

  "Transaction hash"
  txHash: Bytes!

  "Log index in transaction"
  logIndex: BigInt!
}

type TagCoinMetrics @entity {
  "Coin address as ID"
  id: ID!

  "Reference to TAG"
  tag: Tag!

  # Volume Metrics
  "24-hour trading volume in currency"
  tradingVolume24h: BigInt!

  "7-day trading volume in currency"
  tradingVolume7d: BigInt!

  "30-day trading volume in currency"
  tradingVolume30d: BigInt!

  "All-time trading volume in currency"
  tradingVolumeAllTime: BigInt!

  # Price Metrics
  "Current pool price (sqrtPriceX96)"
  currentPriceSqrt: BigInt!

  "Current price in human-readable format"
  currentPrice: BigDecimal!

  "Price 24 hours ago"
  price24hAgo: BigDecimal!

  "24-hour price change percentage"
  priceChange24h: BigDecimal!

  "All-time high price"
  allTimeHigh: BigDecimal!

  "All-time low price"
  allTimeLow: BigDecimal!

  # Trade Counts
  "Total number of trades"
  totalTrades: BigInt!

  "Number of trades in last 24 hours"
  trades24h: BigInt!

  "Number of buy trades"
  buyCount: BigInt!

  "Number of sell trades"
  sellCount: BigInt!

  # Revenue Metrics
  "Total creator earnings in currency"
  creatorEarnings: BigInt!

  "Total platform (ETS) earnings in currency"
  platformEarnings: BigInt!

  "Total fees generated"
  totalFeesGenerated: BigInt!

  # Liquidity Metrics
  "Current pool liquidity"
  currentLiquidity: BigInt!

  # Social Metrics
  "Number of unique traders"
  uniqueTraders: BigInt!

  "Number of current holders"
  holderCount: BigInt!

  # Market Cap
  "Market capitalization (price * supply)"
  marketCap: BigDecimal!

  "Last updated timestamp"
  lastUpdated: BigInt!
}

type TagCoinHolder @entity {
  "Composite ID: coinAddress-holderAddress"
  id: ID!

  "Reference to TAG"
  tag: Tag!

  "Holder wallet address"
  holder: Bytes!

  "Current balance"
  balance: BigInt!

  "Percentage of total supply"
  percentageOwned: BigDecimal!

  "Timestamp when first acquired"
  firstAcquired: BigInt!

  "Timestamp of last activity"
  lastActivity: BigInt!

  "Number of transfers"
  transferCount: BigInt!
}

type TagCoinReward @entity {
  "Composite ID: txHash-logIndex"
  id: ID!

  "Reference to TAG"
  tag: Tag!

  "Currency used (ETH/ZORA)"
  currency: Bytes!

  "Creator payout recipient"
  payoutRecipient: Bytes!

  "Platform referrer (ETS)"
  platformReferrer: Bytes!

  "Trade referrer (if any)"
  tradeReferrer: Bytes

  "Creator payout in currency"
  creatorPayoutCurrency: BigInt!

  "Creator payout in TAG coins"
  creatorPayoutCoin: BigInt!

  "Platform referrer amount in currency"
  platformReferrerAmount: BigInt!

  "Trade referrer amount in currency"
  tradeReferrerAmount: BigInt!

  "Protocol amount in currency"
  protocolAmount: BigInt!

  "Doppler amount in currency"
  dopplerAmount: BigInt!

  "Block timestamp"
  timestamp: BigInt!

  "Transaction hash"
  txHash: Bytes!
}

# Update existing Tag entity
type Tag @entity {
  # ... existing fields ...

  # Trading Metrics (add these)
  "Current market price"
  currentPrice: BigDecimal

  "24-hour trading volume"
  volume24h: BigInt

  "Market capitalization"
  marketCap: BigDecimal

  "Number of holders"
  holderCount: BigInt

  "Trading metrics"
  metrics: TagCoinMetrics

  "Trading history"
  trades: [TagCoinTrade!]! @derivedFrom(field: "tag")

  "Current holders"
  holders: [TagCoinHolder!]! @derivedFrom(field: "tag")

  "Reward distributions"
  rewards: [TagCoinReward!]! @derivedFrom(field: "tag")
}
```

### 2. Mapping Handler Template: `apps/data-api/src/mappings/ZoraV4CoinHook.ts`

```typescript
import { BigInt, BigDecimal, Bytes, log } from "@graphprotocol/graph-ts"
import {
  Swapped,
  CoinMarketRewardsV4,
  LpReward
} from "../generated/ZoraV4CoinHook/ZoraV4CoinHook"
import {
  Tag,
  TagCoinTrade,
  TagCoinMetrics,
  TagCoinReward,
  TagByCoinAddress
} from "../generated/schema"

// Constants
const ZERO_BI = BigInt.fromI32(0)
const ONE_BI = BigInt.fromI32(1)
const SECONDS_IN_DAY = BigInt.fromI32(86400)
const Q96 = BigInt.fromI32(2).pow(96)

// Helper: Convert sqrtPriceX96 to human-readable price
function sqrtPriceToPrice(sqrtPriceX96: BigInt): BigDecimal {
  // price = (sqrtPriceX96 / 2^96)^2
  const sqrtPrice = sqrtPriceX96.toBigDecimal().div(Q96.toBigDecimal())
  return sqrtPrice.times(sqrtPrice)
}

// Helper: Calculate volume in currency from swap amounts
function calculateVolume(amount0: BigInt, amount1: BigInt, isCoinBuy: boolean, isCoinToken0: boolean): BigInt {
  // If coin is token0:
  //   - Buy (isCoinBuy=true): amount1 is currency in (positive)
  //   - Sell (isCoinBuy=false): amount1 is currency out (negative)
  // If coin is token1:
  //   - Buy (isCoinBuy=true): amount0 is currency in (positive)
  //   - Sell (isCoinBuy=false): amount0 is currency out (negative)

  if (isCoinToken0) {
    return amount1.abs()
  } else {
    return amount0.abs()
  }
}

// Helper: Get or create metrics entity
function getOrCreateMetrics(coinAddress: Bytes): TagCoinMetrics {
  let metrics = TagCoinMetrics.load(coinAddress.toHexString())

  if (metrics == null) {
    metrics = new TagCoinMetrics(coinAddress.toHexString())

    // Initialize all fields
    metrics.tradingVolume24h = ZERO_BI
    metrics.tradingVolume7d = ZERO_BI
    metrics.tradingVolume30d = ZERO_BI
    metrics.tradingVolumeAllTime = ZERO_BI
    metrics.currentPriceSqrt = ZERO_BI
    metrics.currentPrice = BigDecimal.fromString("0")
    metrics.price24hAgo = BigDecimal.fromString("0")
    metrics.priceChange24h = BigDecimal.fromString("0")
    metrics.allTimeHigh = BigDecimal.fromString("0")
    metrics.allTimeLow = BigDecimal.fromString("999999999")
    metrics.totalTrades = ZERO_BI
    metrics.trades24h = ZERO_BI
    metrics.buyCount = ZERO_BI
    metrics.sellCount = ZERO_BI
    metrics.creatorEarnings = ZERO_BI
    metrics.platformEarnings = ZERO_BI
    metrics.totalFeesGenerated = ZERO_BI
    metrics.currentLiquidity = ZERO_BI
    metrics.uniqueTraders = ZERO_BI
    metrics.holderCount = ZERO_BI
    metrics.marketCap = BigDecimal.fromString("0")
    metrics.lastUpdated = ZERO_BI
  }

  return metrics as TagCoinMetrics
}

// Helper: Get TAG by coin address
function getTagByCoinAddress(coinAddress: Bytes): Tag | null {
  const lookup = TagByCoinAddress.load(coinAddress.toHexString())
  if (lookup == null) {
    log.warning("Tag not found for coin address: {}", [coinAddress.toHexString()])
    return null
  }
  return Tag.load(lookup.tag)
}

// Main handler: Process swap events
export function handleSwapped(event: Swapped): void {
  // Extract coin address from PoolKey
  // Assuming coin is always token0 in the pool (need to verify)
  const coinAddress = event.params.key.currency0
  const isCoinToken0 = true // TODO: Determine dynamically

  // Get associated TAG
  const tag = getTagByCoinAddress(coinAddress)
  if (tag == null) return

  // Create trade record
  const tradeId = event.transaction.hash.toHexString() + "-" + event.logIndex.toString()
  const trade = new TagCoinTrade(tradeId)

  trade.tag = tag.id
  trade.sender = event.params.sender
  trade.swapSender = event.params.swapSender
  trade.isTrustedSwapSender = event.params.isTrustedSwapSenderAddress
  trade.isCoinBuy = event.params.isCoinBuy
  trade.amount0 = event.params.amount0
  trade.amount1 = event.params.amount1
  trade.volumeInCurrency = calculateVolume(
    event.params.amount0,
    event.params.amount1,
    event.params.isCoinBuy,
    isCoinToken0
  )
  trade.priceAfterSwap = event.params.sqrtPriceX96
  trade.price = sqrtPriceToPrice(event.params.sqrtPriceX96)
  trade.timestamp = event.block.timestamp
  trade.blockNumber = event.block.number
  trade.txHash = event.transaction.hash
  trade.logIndex = event.logIndex
  trade.save()

  // Update metrics
  const metrics = getOrCreateMetrics(coinAddress)
  metrics.tag = tag.id

  // Update volume
  metrics.tradingVolumeAllTime = metrics.tradingVolumeAllTime.plus(trade.volumeInCurrency)

  // Update price
  const newPrice = sqrtPriceToPrice(event.params.sqrtPriceX96)
  metrics.currentPriceSqrt = event.params.sqrtPriceX96
  metrics.currentPrice = newPrice

  // Update high/low
  if (newPrice.gt(metrics.allTimeHigh)) {
    metrics.allTimeHigh = newPrice
  }
  if (newPrice.lt(metrics.allTimeLow)) {
    metrics.allTimeLow = newPrice
  }

  // Update trade counts
  metrics.totalTrades = metrics.totalTrades.plus(ONE_BI)
  if (event.params.isCoinBuy) {
    metrics.buyCount = metrics.buyCount.plus(ONE_BI)
  } else {
    metrics.sellCount = metrics.sellCount.plus(ONE_BI)
  }

  // TODO: Update 24h metrics (requires time-based logic)
  // TODO: Track unique traders (requires Set-like structure)

  metrics.lastUpdated = event.block.timestamp
  metrics.save()

  // Update TAG entity
  tag.currentPrice = newPrice
  tag.volume24h = metrics.tradingVolume24h
  tag.marketCap = newPrice.times(BigDecimal.fromString("1000000")) // TODO: Get actual supply
  tag.metrics = metrics.id
  tag.save()

  log.info("Processed swap for TAG {} - Price: {}, Volume: {}", [
    tag.id,
    newPrice.toString(),
    trade.volumeInCurrency.toString()
  ])
}

// Handler: Process fee distribution events
export function handleCoinMarketRewardsV4(event: CoinMarketRewardsV4): void {
  const coinAddress = event.params.coin

  // Get associated TAG
  const tag = getTagByCoinAddress(coinAddress)
  if (tag == null) return

  // Create reward record
  const rewardId = event.transaction.hash.toHexString() + "-" + event.logIndex.toString()
  const reward = new TagCoinReward(rewardId)

  reward.tag = tag.id
  reward.currency = event.params.currency
  reward.payoutRecipient = event.params.payoutRecipient
  reward.platformReferrer = event.params.platformReferrer
  reward.tradeReferrer = event.params.tradeReferrer
  reward.creatorPayoutCurrency = event.params.marketRewards.creatorPayoutAmountCurrency
  reward.creatorPayoutCoin = event.params.marketRewards.creatorPayoutAmountCoin
  reward.platformReferrerAmount = event.params.marketRewards.platformReferrerAmountCurrency
  reward.tradeReferrerAmount = event.params.marketRewards.tradeReferrerAmountCurrency
  reward.protocolAmount = event.params.marketRewards.protocolAmountCurrency
  reward.dopplerAmount = event.params.marketRewards.dopplerAmountCurrency
  reward.timestamp = event.block.timestamp
  reward.txHash = event.transaction.hash
  reward.save()

  // Update metrics
  const metrics = getOrCreateMetrics(coinAddress)
  metrics.creatorEarnings = metrics.creatorEarnings.plus(
    event.params.marketRewards.creatorPayoutAmountCurrency
  )
  metrics.platformEarnings = metrics.platformEarnings.plus(
    event.params.marketRewards.platformReferrerAmountCurrency
  )
  metrics.totalFeesGenerated = metrics.totalFeesGenerated
    .plus(event.params.marketRewards.creatorPayoutAmountCurrency)
    .plus(event.params.marketRewards.platformReferrerAmountCurrency)
    .plus(event.params.marketRewards.tradeReferrerAmountCurrency)
    .plus(event.params.marketRewards.protocolAmountCurrency)
    .plus(event.params.marketRewards.dopplerAmountCurrency)
  metrics.save()

  log.info("Processed rewards for TAG {} - Creator: {}, Platform: {}", [
    tag.id,
    event.params.marketRewards.creatorPayoutAmountCurrency.toString(),
    event.params.marketRewards.platformReferrerAmountCurrency.toString()
  ])
}

// Handler: Process LP reward events
export function handleLpReward(event: LpReward): void {
  const coinAddress = event.params.coin

  // Get associated TAG
  const tag = getTagByCoinAddress(coinAddress)
  if (tag == null) return

  // Update liquidity metrics
  const metrics = getOrCreateMetrics(coinAddress)
  metrics.currentLiquidity = event.params.liquidity
  metrics.save()

  log.info("Updated liquidity for TAG {} - Liquidity: {}", [
    tag.id,
    event.params.liquidity.toString()
  ])
}

// TODO: Add time-based cleanup for 24h/7d/30d metrics
// TODO: Add handler for ERC-20 Transfer events (holder tracking)
// TODO: Add unique trader tracking with proper Set implementation
```

### 3. Subgraph Configuration Addition: `apps/data-api/subgraph.yaml`

Add this data source after the existing ZoraFactory:

```yaml
  # Zora V4 Hook for trading events
  - kind: ethereum/contract
    name: ZoraV4CoinHook
    network: base-sepolia
    source:
      # TODO: Find actual hook address on Base Sepolia
      address: "0x0000000000000000000000000000000000000000"
      abi: ZoraV4CoinHook
      startBlock: 32359834  # Same as ZoraFactory
    mapping:
      kind: ethereum/events
      apiVersion: 0.0.9
      language: wasm/assemblyscript
      file: ./src/mappings/ZoraV4CoinHook.ts
      entities:
        - Tag
        - TagCoinTrade
        - TagCoinMetrics
        - TagCoinReward
        - TagCoinHolder
      abis:
        - name: ZoraV4CoinHook
          file: ./../../research/zora-protocol/packages/coins/src/interfaces/IZoraV4CoinHook.json
      eventHandlers:
        - event: Swapped(address,address,bool,(address,address,uint24,int24,address),bytes32,(bool,int256,uint160),int128,int128,bool,bytes,uint160)
          handler: handleSwapped
        - event: CoinMarketRewardsV4(address,address,address,address,address,address,address,(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256))
          handler: handleCoinMarketRewardsV4
        - event: LpReward(indexed address,indexed address,uint256,int24,uint128)
          handler: handleLpReward

# Add template for dynamic TAG coin tracking
templates:
  # ... existing ETSChannel template ...

  - name: TagCoin
    kind: ethereum/contract
    network: base-sepolia
    source:
      abi: ERC20
    mapping:
      kind: ethereum/events
      apiVersion: 0.0.9
      language: wasm/assemblyscript
      file: ./src/mappings/TagCoin.ts
      entities:
        - TagCoinHolder
      abis:
        - name: ERC20
          file: ./abis/ERC20.json
      eventHandlers:
        - event: Transfer(indexed address,indexed address,uint256)
          handler: handleTransfer
```

### 4. Explorer UI Components

#### Dashboard Page: `apps/explorer/app/page.tsx`

```tsx
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useQuery } from "@apollo/client"
import { formatEther } from "viem"
import { DASHBOARD_QUERY } from "@/lib/graphql/queries"

export default function DashboardPage() {
  const { data, loading, error } = useQuery(DASHBOARD_QUERY, {
    pollInterval: 30000, // 30 second polling
  })

  if (loading) {
    return <DashboardSkeleton />
  }

  if (error) {
    return <div>Error loading dashboard: {error.message}</div>
  }

  const stats = data?.platformStats || {}
  const trendingTags = data?.trendingTags || []
  const recentTrades = data?.recentTrades || []

  return (
    <div className="container mx-auto p-6">
      <h1 className="text-4xl font-bold mb-8">TAG Explorer Dashboard</h1>

      {/* Platform Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
        <Card>
          <CardHeader>
            <CardTitle>Total TAGs</CardTitle>
            <CardDescription>Minted TAG coins</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{stats.totalTags || 0}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>24h Volume</CardTitle>
            <CardDescription>Trading volume</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              {formatEther(stats.volume24h || "0")} ETH
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Active Traders</CardTitle>
            <CardDescription>Last 24 hours</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{stats.activeTraders24h || 0}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Total Fees</CardTitle>
            <CardDescription>Platform earnings</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              {formatEther(stats.totalPlatformEarnings || "0")} ETH
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Trending TAGs */}
      <Card className="mb-8">
        <CardHeader>
          <CardTitle>Trending TAGs</CardTitle>
          <CardDescription>Top performers by 24h volume</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {trendingTags.map((tag: any) => (
              <div key={tag.id} className="border rounded p-4">
                <div className="font-bold text-lg">{tag.displayVersion}</div>
                <div className="text-sm text-gray-600">#{tag.tagId}</div>
                <div className="mt-2">
                  <div>Price: {tag.metrics?.currentPrice || "0"} ETH</div>
                  <div>24h Vol: {formatEther(tag.metrics?.tradingVolume24h || "0")} ETH</div>
                  <div className={tag.metrics?.priceChange24h > 0 ? "text-green-600" : "text-red-600"}>
                    {tag.metrics?.priceChange24h > 0 ? "+" : ""}{tag.metrics?.priceChange24h || 0}%
                  </div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Recent Trades */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Trades</CardTitle>
          <CardDescription>Latest TAG coin trades</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b">
                  <th className="text-left p-2">TAG</th>
                  <th className="text-left p-2">Type</th>
                  <th className="text-left p-2">Amount</th>
                  <th className="text-left p-2">Price</th>
                  <th className="text-left p-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {recentTrades.map((trade: any) => (
                  <tr key={trade.id} className="border-b">
                    <td className="p-2">{trade.tag.displayVersion}</td>
                    <td className="p-2">
                      <span className={trade.isCoinBuy ? "text-green-600" : "text-red-600"}>
                        {trade.isCoinBuy ? "BUY" : "SELL"}
                      </span>
                    </td>
                    <td className="p-2">{formatEther(trade.volumeInCurrency)} ETH</td>
                    <td className="p-2">{trade.price} ETH</td>
                    <td className="p-2">{new Date(Number(trade.timestamp) * 1000).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function DashboardSkeleton() {
  return (
    <div className="container mx-auto p-6">
      <Skeleton className="h-12 w-64 mb-8" />
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
        {[1, 2, 3, 4].map((i) => (
          <Card key={i}>
            <CardHeader>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-32 mt-2" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-20" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
```

### 5. GraphQL Queries: `apps/explorer/lib/graphql/queries.ts`

```typescript
import { gql } from "@apollo/client"

export const DASHBOARD_QUERY = gql`
  query DashboardStats {
    platformStats: platform(id: "1") {
      totalTags
      volume24h
      activeTraders24h
      totalPlatformEarnings
    }

    trendingTags: tags(
      first: 6
      orderBy: volume24h
      orderDirection: desc
      where: { status: MINTED }
    ) {
      id
      tagId
      displayVersion
      machineName
      metrics {
        currentPrice
        tradingVolume24h
        priceChange24h
        totalTrades
      }
    }

    recentTrades: tagCoinTrades(
      first: 10
      orderBy: timestamp
      orderDirection: desc
    ) {
      id
      tag {
        displayVersion
      }
      isCoinBuy
      volumeInCurrency
      price
      timestamp
      swapSender
    }
  }
`

export const TAGS_TABLE_QUERY = gql`
  query TagsTable($skip: Int!, $first: Int!, $orderBy: String!, $orderDirection: String!) {
    tags(
      skip: $skip
      first: $first
      orderBy: $orderBy
      orderDirection: $orderDirection
      where: { status: MINTED }
    ) {
      id
      tagId
      displayVersion
      machineName
      coinAddress
      timestamp
      creatorUser {
        id
      }
      metrics {
        currentPrice
        tradingVolume24h
        marketCap
        totalTrades
        holderCount
      }
    }
  }
`

export const USER_RANKINGS_QUERY = gql`
  query UserRankings {
    topCreators: users(
      first: 10
      orderBy: createdTagsTaggingFeeRevenue
      orderDirection: desc
      where: { isCreator: true }
    ) {
      id
      tagsCreated
      createdTagsTaggingFeeRevenue
    }

    topTraders: users(
      first: 10
      orderBy: taggingRecordTxns
      orderDirection: desc
    ) {
      id
      taggingRecordTxns
      feesPaid
    }
  }
`
```

## Testing Checklist

### Phase 1: Graph Testing
- [ ] Find ZoraV4CoinHook address on Base Sepolia
- [ ] Deploy updated subgraph locally
- [ ] Create test TAG via CLI
- [ ] Verify CoinCreatedV4 event indexed
- [ ] Execute manual trade (if possible)
- [ ] Verify Swapped event indexed
- [ ] Check metrics calculations

### Phase 2: UI Testing
- [ ] Dashboard loads with real data
- [ ] Stats cards show correct values
- [ ] Trending TAGs display properly
- [ ] Recent trades table populates
- [ ] Tags table sorting works
- [ ] Pagination functions correctly
- [ ] 30-second polling updates data

### Phase 3: Integration Testing
- [ ] Create multiple TAGs
- [ ] Verify all appear in Explorer
- [ ] Test with high-volume TAG
- [ ] Verify price calculations
- [ ] Check fee distribution tracking
- [ ] Monitor performance

## Open Questions for Tomorrow

1. **Hook Address Discovery**
   - Check Zora documentation for Base Sepolia deployments
   - Search blockchain explorer for hook contract
   - Ask in Zora Discord/support channels

2. **Dynamic Coin Tracking**
   - How to automatically index new TAG coins as they're deployed?
   - Use Graph Protocol templates or manual data source creation?

3. **Historical Data**
   - How far back should we index trading events?
   - Storage and performance implications?

4. **Price Calculation**
   - Verify sqrtPriceX96 conversion formula
   - Handle token decimal places correctly

5. **Holder Tracking**
   - Full ERC-20 Transfer event indexing needed?
   - Performance impact of tracking all holders?

## Resources

### Documentation
- [Zora Coins Documentation](https://docs.zora.co/coins)
- [Graph Protocol Docs](https://thegraph.com/docs)
- [Uniswap V4 Hooks](https://docs.uniswap.org/contracts/v4/overview)

### Code References
- Hook Interface: `/research/zora-protocol/packages/coins/src/interfaces/IZoraV4CoinHook.sol`
- Current Subgraph: `/apps/data-api/subgraph.yaml`
- Zora SDK: `/apps/explorer/lib/zora-service.ts`

### Testing Tools
- Graph Node Local: http://localhost:8000
- GraphQL Playground: http://localhost:8000/subgraphs/name/ets/ets-subgraph
- Base Sepolia Explorer: https://sepolia.basescan.org

## Notes

This implementation focuses on MVP functionality to get trading data flowing into the Explorer UI. Future enhancements could include:
- WebSocket subscriptions for real-time updates
- Advanced charting with TradingView or similar
- Swap interface integration
- Liquidity provision UI
- Creator analytics dashboard

The key insight from research is that all trading data flows through the ZoraV4CoinHook contract, making it the single source of truth for TAG coin trading activity.