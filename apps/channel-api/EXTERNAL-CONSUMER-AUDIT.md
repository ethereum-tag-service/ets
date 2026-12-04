# Legacy ETSChannel Consumer Audit

Date: 2026-04-29 UTC
Cutover update: 2026-05-12 UTC (`ets-1csp.48`)
Repo update: 2026-12-03 UTC (`ets-zpdc.30`). t4.ag moved to its own repo, github.com/ethereum-tag-service/t4ag. The `apps/t4ag` paths below are as audited on 2026-04-29.
Bead: `ets-1csp.37`

## Release-gate decision

Hard cutover is approved as of 2026-05-12.

The 2026-04-29 audit found no external consumers that require compatibility wrappers. The blocking repo-owned caller was `packages/ets-cli`, which has since migrated to the unified Channel API envelope. App adapters such as Tagcaster (github.com/ethereum-tag-service/tagcaster) live outside this repository and target the post-cutover surface.

The conditional wrapper-and-soak path in `ets-1csp.42` remains deferred.

## Scope

This audit covers the legacy caller surface targeted for removal or migration:

- Direct self-service raw-input calls:
  - `applyTags((string,string[],string)[])` → `0x42a7bfa5`
  - `replaceTags((string,string[],string)[])` → `0x0f9becab`
  - `removeTags((string,string[],string)[])` → `0x1002bc83`
- Owner-relay calls:
  - `applyTagsFor((string,string[],string)[],address)` → `0xb9dd45b6`
  - `applyTagsForMany((string,string[],string)[],address[])` → `0x9e712bf0`
  - `applyTagsForManyBestEffort((string,string[],string)[],address[],bytes32[])` → `0x71c60d90`

Historical `replaceTagsFor*` and `removeTagsFor*` names were also searched in repo and planning material, but they are not present in the current deployed ABI exported by `packages/contracts/contracts/channels/interfaces/IETSChannel.sol`.

## Repeatable method

```bash
rg -n "functionName: \"(applyTags|replaceTags|removeTags|applyTagsFor|applyTagsForMany|applyTagsForManyBestEffort)\"" apps packages -g '!**/test/**' -g '!**/tests/**'
pnpm --filter @ethereum-tag-service/ets-cli ets channel list --network baseSepolia --output json
pnpm --filter @ethereum-tag-service/ets-cli ets channel list --network base --output json
cast sig 'applyTags((string,string[],string)[])'
cast sig 'replaceTags((string,string[],string)[])'
cast sig 'removeTags((string,string[],string)[])'
cast sig 'applyTagsFor((string,string[],string)[],address)'
cast sig 'applyTagsForMany((string,string[],string)[],address[])'
cast sig 'applyTagsForManyBestEffort((string,string[],string)[],address[],bytes32[])'
curl -L -A 'Mozilla/5.0' "https://sepolia.basescan.org/txs?a=<channel-address>"
```

Evidence sources used in this run:

- Repo source under `apps/` and `packages/`
- `packages/contracts/src/deployments.ts`
- Base Sepolia channel inventory from ETS CLI RPC/subgraph lookup
- BaseScan transaction pages for deployed Base Sepolia channels

## Repo-owned caller findings

| Integration | Evidence | Legacy ABI pattern | Impact on cutover | Required migration or wrapper path |
| --- | --- | --- | --- | --- |
| ETS CLI | `packages/ets-cli/src/commands/tags.ts` | `applyTags(...)`, `removeTags(...)`, `replaceTags(...)` | Breaks current operator/user CLI write commands | Migrate CLI writes to the replacement contract/API surface first, or keep exact-match wrappers for these three direct selectors until CLI is updated |
| ETS CLI testdata helper | `packages/ets-cli/src/commands/testdata.ts` | `applyTags(...)` | Dev/test helper only, not a production rollout blocker by itself | Update alongside CLI migration; wrapper acceptable if CLI migration lags |
| `t4ag` | `apps/t4ag/hooks/use-resolved-channel.ts`, `apps/t4ag/components/mint-tag-form.tsx` | No legacy tagging write calls. Reads channel by name and uses `createAndMintTagCoin(...)` / `mintTagCoin(...)` only | Not blocked by tagging ABI removal | No action required for this bead |

Additional repo sweep result:

- No other non-test repo callers of `applyTags`, `replaceTags`, `removeTags`, `applyTagsFor`, `applyTagsForMany`, or `applyTagsForManyBestEffort` were found outside the locations listed above.
- `packages/contracts/scripts/integration/test-batch-tagging.ts` uses relay functions, but it is an integration script, not a deployed runtime integration.

## Base Sepolia channel history

Repo-tracked Base Sepolia deployment exists. `packages/contracts/src/deployments.ts` resolves:

- `accessControls`: `0x54BeBB95D50233268947652ce94de4a59d41D5Cc`
- `channelFactory`: `0xa1727e540e8B81ac74AF732aDc2451cBdF86c5fE`

`pnpm --filter @ethereum-tag-service/ets-cli ets channel list --network baseSepolia --output json` returned the following deployed channels on 2026-04-29:

| Channel name | Address | Onchain method history summary | Release implication |
| --- | --- | --- | --- |
| `t4.ag` | `0xc91d96c5e671dc496a66218200c5438397072b16` | BaseScan tx page shows `Create And Mint Tag Coin` x9 and `Mint Tag Coin` x1. No legacy tagging or relay methods observed. | Not a legacy tagging consumer from observed history |
| `ETSChannel` | `0x91e3c9e78a810237b0745572a5e7ceef9e435945` | BaseScan tx page shows `Create And Mint Tag Coin` x2, `Get Or Create Tag Ids` x1, `Mint Tag Coin` x2. No legacy tagging or relay methods observed. | Not a live legacy tagging caller from observed history |
| `TestChannel1` | `0x6afd94094b36607a925fd480182da050534dd0c5` | BaseScan tx page shows `Apply Tags` x7. | Direct raw-input selector is still exercised on a deployed Sepolia channel |
| `t4ag` | `0x5f4cbf6f562e70dfe7a91a6b189079809bd09a0c` | BaseScan tx page shows no matching entries. | No observed usage |
| `TestChannel2` | `0x0537be78378ac313f0b0009bcc1b6448cdb230fe` | BaseScan tx page shows `Apply Tags` x8. | Direct raw-input selector is still exercised on a deployed Sepolia channel |

Sepolia conclusion:

- Observed direct-call usage: yes, via `Apply Tags` on `TestChannel1` and `TestChannel2`
- Observed relay usage: no `Apply Tags For`, `Apply Tags For Many`, or `Apply Tags For Many Best Effort` method labels were observed on the inspected deployed channels
- Observed replace/remove usage: none on inspected deployed channels

These Sepolia findings do not prove public external dependence on relay selectors, but they do prove the direct raw-input selector family is still live on deployed channels and cannot be treated as dead surface.

BaseScan pages used:

- `https://sepolia.basescan.org/txs?a=0xc91d96c5e671dc496a66218200c5438397072b16`
- `https://sepolia.basescan.org/txs?a=0x91e3c9e78a810237b0745572a5e7ceef9e435945`
- `https://sepolia.basescan.org/txs?a=0x6afd94094b36607a925fd480182da050534dd0c5`
- `https://sepolia.basescan.org/txs?a=0x5f4cbf6f562e70dfe7a91a6b189079809bd09a0c`
- `https://sepolia.basescan.org/txs?a=0x0537be78378ac313f0b0009bcc1b6448cdb230fe`

## Base mainnet finding

This repo does not currently carry a production deployment map for ETS contracts:

- `packages/contracts/src/deployments.ts` returns `null` for `production`
- `pnpm --filter @ethereum-tag-service/ets-cli ets channel list --network base --output json` failed with `Contract accessControls not deployed on base`

Result:

- No repo-tracked Base mainnet channel inventory was available to inspect on 2026-04-29
- This means the repo provides no production contract binding that would justify preserving legacy selectors for a known mainnet deployment
- It also means the team should not claim a verified mainnet absence beyond what the repo currently tracks

## Community and distribution surface check

- Repo-local sweep found no additional distribution or community app runtime that submits the legacy tagging ABI beyond the callers listed above.
- `apps/t4ag` is a coin-minting consumer, not a legacy tagging writer.
- Public GitHub code-search exact queries for the selector families were attempted, but unauthenticated GitHub code search does not expose a reliable public result payload for this audit. Treat that leg as inconclusive rather than as proof of absence.

The public-search leg was inconclusive on 2026-04-29. The cutover decision therefore relies on repo-owned migration state plus the absence of identified external consumers in the available audit sources.

## Binary outcome

Release outcome: direct cutover approved.

Why:

1. The audit found no external consumers that need wrappers.
2. ETS CLI has migrated off the raw-input direct-call selectors.
3. App adapters such as Tagcaster (github.com/ethereum-tag-service/tagcaster) are not cutover dependencies and target the post-cutover ABI.

Minimum safe path before removal:

1. Confirm generated `ETSChannel` ABI selector absence.
2. Confirm non-live repo-local legacy references are documented and excluded from deployment readiness.
3. Publish the cutover outcome in operator docs.
