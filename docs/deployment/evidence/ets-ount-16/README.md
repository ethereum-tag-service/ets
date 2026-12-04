<!-- last-verified: 2026-11-25 -->
# ets-ount.16: live autonomous A2A proof (Base Sepolia)

An agent wallet signed a SELF tagging request carrying target data and
submitted it straight to the ETSChannel contract. No ETS HTTP write service,
processor or ETS-held key took part. The observation was indexed as an
immutable, attributed record and is searchable and readable in ETScan. A
t4.ag TAG coin launch is visible through the same deployment and graph.

Deployment: [BASE-SEPOLIA-DEPLOYMENT.md](../../BASE-SEPOLIA-DEPLOYMENT.md).

## The submission

| Field | Value |
|---|---|
| Time | 2026-11-25T20:21Z |
| Agent (tagger) | `0xFa8A61D4d5FA9743E640A21bA95C4913FF2A2B18`, a test wallet outside the ETS key set that holds no ETS role (its first transaction was the ets-ount.15 smoke tagging; this is its second) |
| Command | `ets tags apply https://eips.ethereum.org/EIPS/eip-20 "#erc20" "#tokenstandard" --network baseSepolia --attribution self --self-fund --target-data-file target-data.json` |
| Path | `channel.applyTags(request, payload, auth)`, signed locally, sent from the agent to ETSChannel `0x2a847d17a9b144f186775AFC3f73966310424629` |
| Attribution | SELF (signed request; the channel records funding mode SPONSORED) |
| Fee | 0.0003 ETH attached by the agent as `msg.value`: 2 new tags × `taggingFee` + 1 × `targetDataFee` |
| Transaction | `0xa3a95f0fc893d53bd4a689917a989d9615c7bdb70309b7911e9a9185ea90fc75`, block 63581009, status success |
| Request hash | `0x4f7399f8167b6c465c28588a7b03a75213299ab4e6cd5fc4043e9c25dabbf5d9` |

### Target-data envelope

`target-data.json`, version 1, 208 bytes, signed and submitted byte for byte:

```json
{"title":"ERC-20 token standard","description":"Agent-authored observation for the ETS autonomous A2A proof: the fungible token interface most Ethereum tokens implement.","publishedAt":"2015-11-19T00:00:00Z"}
```

keccak256 of the bytes: `0x4f5601001430e2167e8d513cf86bd3c56e7916301b00033d55e09d07bf774791`.
The indexed `targetDataHash` is the same value.

The first attempt used `"publishedAt":"2015-11-19"`. The CLI rejected it
before signing (v0 metadata requires a full UTC timestamp), so nothing was
sent.

## Indexed result (subgraph v0.1.1)

| Entity | ID | Result |
|---|---|---|
| Observation | `0xa3a95f0f…ea90fc75` + log 8 | `VALID`, `SELF`, version 1, tagger the agent, channel ETSChannel |
| Tagging record | `4567891776770002167280955226718872146412310635656249312639681716435635931167` | `SELF`, `#erc20` `#tokenstandard`, gas and fee paid by the agent |
| Target | `73527540150612184841748383480937466347159407653792257082913500555187416265512` | `https://eips.ethereum.org/EIPS/eip-20` |

- Full-text search for "ERC-20" (`targetDataObservationSearch`) returns the
  observation (`graphql-observation.json`).
- `graphql-v0.1.1.json`: record, operation, observation and the t4.ag tag from
  deployment `QmWZBjHqVNTuvkGH4XQpmFr55qYwTGTtyPq45D42z3Eb1Z`, no indexing errors.
- `graphql-observation.json` and `graphql-record-and-mint.json` were captured
  from v0.1.0 minutes after the run. v0.1.0 listed the channel as fee sponsor;
  v0.1.1 corrects that (ets-sgls, PRs #787 and #788).
- `graphql-channel-api-request.json`: the channel-level request. Its
  `feeSponsor` still names the channel (follow-up ets-x2fb).

## ETScan

- Target: https://sepolia.scan.ets.xyz/targets/73527540150612184841748383480937466347159407653792257082913500555187416265512
- Record: https://sepolia.scan.ets.xyz/records/4567891776770002167280955226718872146412310635656249312639681716435635931167

Captured 2026-11-25 22:31Z from production deploy `8ebe1516` on subgraph
v0.1.1: `etscan-target.png` and `etscan-record.png`.

The target page shows the observation as shown-by-default with title,
description, published-at, producer, channel, transaction, block and log
index, and "No observation is canonical truth". "First tagged by" is the
agent. The record page shows SELF attribution, and gas paid by and fee
sponsor are both the agent.

## t4.ag launch through the same graph

`#ethereum` (tag 2) is `TOKENIZED` through the t4.ag channel
`0x08Bd90ed07A9E3a47269E939D3aE31c0e6043bf2`: coin
`0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88`, minter
`0xc2e3b4a0070ecbde6c60ce6262e983b68d5228a8`, launch transaction
`0x43b03a825665bd0aa5d5f6b99502142fceef69814ccf0247e935a388e3fd961a`
(block 63500937). The project owner reported launching it from the t4.ag
app; the evidence here is the graph state, not the owner's wallet.

## No ETS processor or write service was running

`process-snapshot-before.txt` (20:20:44Z) and `process-snapshot-after.txt`
(20:21:21Z) bracket the transaction (block time 20:21:10Z) and show the same
service states:

- Fly `ets-core-processor-staging`: app suspended, its one machine stopped
  (machine last updated 2026-11-19).
- Fly `tagcaster-processor-staging`: app suspended, both machines stopped
  (last updated 2026-11-19).
- Fly `ets-tagcaster-research`: suspended, no machines.
- Channel API: no Fly app; `/healthz` on `api.ets.xyz` and
  `api-staging.ets.xyz` returns 404.
- No local process matching `channel-api|tagcaster|processor|fastify`; local
  Postgres and Anvil containers exited.

Still running: two Fly Postgres apps, Fly Prometheus, and on this host
`ets-mcp.service` (the repository's read-only MCP connector for claude.ai).
None holds an ETS role (`role-grants.txt`), and the transaction went from
the agent directly to ETSChannel (`tx-receipt.json`). The Vercel-hosted
apps hold no signing path: t4.ag has no API routes and writes only through
the connected user's wallet, and ETScan's `pages/api/internal/*` routes
never sign or send a transaction.

## No processor role, key or fallback

- `role-grants.txt` lists every `RoleGranted`, `RoleRevoked` and
  `RoleAdminChanged` on ETSAccessControls since deployment: DEFAULT_ADMIN to
  the deployer and platform, CHANNEL_ADMIN to both, SMART_CONTRACT to the
  deployer, CHANNEL_FACTORY to the factory, CHANNEL to ETSChannel and t4.ag.
  No processor or enrichment role exists, and nothing was granted after the
  t4.ag channel.
- The address of the former `ETS_PROCESSOR_KEY` (`0x7559…098a`) holds no role.
- The contracts contain no processor or enrichment write path: target data
  arrives only inside the tagging transaction and is emitted as
  `TargetDataObserved` (`packages/contracts/contracts/ETSTarget.sol:152`).
  The subgraph builds the observation from that log alone
  (`apps/data-api/src/mappings/ETSTarget.ts:82`, `handleTargetDataObserved`),
  with no IPFS or HTTP data source.
- The transaction's nine logs (`tx-receipt.json`) all come from ETS
  contracts: Core (4), ETSTarget (2), ETSToken (2) and the Channel API policy
  plugin (1).

## Files

| File | Contents |
|---|---|
| `target-data.json`, `target-data.hash` | Exact bytes submitted and their keccak256 |
| `agent-submission.txt` | CLI output of the submission |
| `tx-receipt.json` | from, to, value, block, status, gas, log addresses |
| `graphql-*.json` | Subgraph responses described above |
| `process-snapshot-*.txt` | Service state before and after the submission |
| `role-grants.txt` | All AccessControls role events since deployment (Alchemy `eth_getLogs`, block 63220271 to latest, captured 2026-11-25) |
| `etscan-target.png`, `etscan-record.png` | ETScan target and record pages |
