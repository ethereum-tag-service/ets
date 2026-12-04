<!-- last-verified: 2026-12-04 -->
# Base Sepolia Deployment Record

Current ETS deployment on Base Sepolia (chain 84532). Deployed fresh for
epic `ets-ount` (autonomous target data; no ETS Core Processor). The
previous deployment's Ignition journal is archived at
`packages/contracts/ignition/archive/chain-84532-pre-ets-ount/` and is no
longer read by exports or the subgraph.

- Deployed: 2026-11-25, from `main` at `d53e9fac`
- Ignition journal: `packages/contracts/ignition/deployments/chain-84532/`
- Deployer (ETSAdmin): `0x79ad5B204d8050A762925C093e90214AB8aCc262`
- Platform (ETSPlatform, treasury): `0xd0883EC0d40106dbf99bB457A2a97e81444df026`
- No processor role, key, wallet, queue, or service was provisioned.

## Contracts

Proxies are the addresses to integrate with. Implementations are verified on
Basescan; proxies are auto-detected.

| Contract | Address | Deploy block |
|---|---|---|
| ETSAccessControls (proxy) | `0x26F4B4767e924DA5C799AFBC3745391E49634e9E` | 63220288 |
| ETSTarget (proxy) | `0x0F49a17A4efaDb827D31F6E6C6c6B6c9C6c537BE` | 63220302 |
| ETSToken (proxy) | `0x77616c90aC24Ef6177539d00A8169D596793F6eD` | 63220316 |
| ETS Core (proxy) | `0x9200b9bf715892aD2761D7E932b29E6f0940b78b` | 63220331 |
| ETS Core (implementation) | `0xfcBCa96080f5427FF27c11002Ce3c96677DD53B6` | 63220324 |
| ETSChannelFactory | `0x9E4eD13E31CDBF45886Ec52308aA013367ba34B6` | 63220391 |
| ETSChannelBeacon | `0x565ADe31D5c99c08800841537Bb99Ef63A1192ac` | 63220344 |
| ETSChannel (beacon implementation, v0.1.0) | `0x9d25Bd9c3d17ECeF0A29b0370621F04F09c98413` | 67406948 |
| ChannelApiPolicyPlugin | `0xAC23A4a7340cEe9e30E6B05023097B0FFEbCaAe9` | 63220384 |
| ChannelApiSettlementRouter | `0x2BaEA32C90F53Bc4d71C481B5347ea5934ABf2EE` | 63220398 |
| TaggerGatePlugin | `0x3E116c4ecfa131847D59212104477Bf0351F010A` | 63220351 |
| ChannelFeePlugin | `0xCa80BbF4B200FB89a075a5C22d28f9157A35E6dC` | 63220359 |
| ETSPluginDefaults | `0x1e6E4C7422C4403451E409D891FBf0d893A06c38` | 63220368 |
| ETS Reference Channel ("ETSChannel") | `0x2a847d17a9b144f186775AFC3f73966310424629` | created by `configure-ets.ts` |

### Upgrades

- 2026-12-04, ETSChannel v0.1.0 (channel URL and description, ets-zpdc.31,
  #861), from `main` at `9a681161` with the Ignition module
  `ETSChannelProfileUpgrade`. The deployer deployed the logic in
  `0xca835add685de8ebbcfa41bd871d63b3be74d466c7f016b1b12a3715bc064f93`
  (block 67406948). The platform address called `ETSChannelBeacon.update` in
  `0x013034a93860d55ce3b704f8853331454dd4fcacc9bcad034ecca60840ee0752`
  (block 67406955). The previous logic was
  `0x76F6B9A36574Ce2937aB830CA076FbD52386e867` (v0.0.1, block 63220338).
  Read back after the upgrade: the ETSChannel, t4.ag and Tagcaster channels
  report `VERSION` `0.1.0` with name, owner and paused state unchanged, and
  an empty URL and description. The logic is verified on Basescan.

Subgraph start blocks come from the journal via
`apps/data-api/scripts/generate-yaml.ts` (`pnpm generate-yaml:staging:base`).

## Subgraph

- Graph Studio subgraph `ets-base-sepolia-staging`, version `v0.1.5`
  (deployment `QmZ19JA1F4H35fT3y6eZ7oVEVoMdJ6gWetmQV4XwtUQcNG`), deployed
  to Studio and published to The Graph Network on 2026-12-04. Same
  contracts, start blocks and templates as v0.1.4. It adds `Channel.url`
  and `Channel.description`, the values a channel owner sets with
  `setChannelProfile` (ets-zpdc.31, #861). Both are null until the owner
  sets a value.
- Query URL: `https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/v0.1.5`
- The apps below read `v0.1.5` since 2026-12-04 (ets-zpdc.35).
- `v0.1.4` (deployment `QmbZnxwsR8QwBQrTKRx4Dxdwfeje9xDdjUdK8QL5yhuxcD`),
  published to The Graph Network on 2026-12-03, is the previous version.
  It counts a mint in `Platform.mintedTagCount` once when the tag is first
  indexed already tokenized (ets-zpdc.23, #855). `Tag.status` is
  `REGISTERED` or `TOKENIZED` (ets-zpdc.21).
  Query URL: `https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/v0.1.4`
- `v0.1.3` (deployment `QmXrYCBYcn2gzJuHBVCHzjnE9De7FYVcmZD61hycDTgx4r`) is
  still published, to be retired (ets-53cr).
  In v0.1.3 `PENDING` became `REGISTERED`, and `MINTED` and `FAILED` were
  removed (ets-zpdc.21). Its `mintedTagCount` misses a mint when the tag is
  first indexed at the mint.
- `v0.1.2` (build `QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF`) is still
  published, to be retired. It records the
  target-data fee next to the tagging fee: per operation and record
  (`targetDataFeeWei`, `totalFeeWei`), per observation, and in the sponsor
  and platform totals (ets-565u). Its `Tag.status` for a tag with no coin
  is `PENDING`.
- `v0.1.1` (build `QmWZBjHqVNTuvkGH4XQpmFr55qYwTGTtyPq45D42z3Eb1Z`) indexes the
  same contracts and credits a self-funded tagging fee to the wallet that sent
  it (ets-sgls), but lacks the target-data fee fields: its per-operation,
  per-record and sponsor fee figures count the tagging fee only.
- `v0.1.0` (build `QmRw5TzjdtWxAyK4QsfxFLwr5YoJS7iGyWHUpT65ogAGzs`) indexes the
  same contracts but credits every tagging fee to the channel.
- The older `v0.0.28` version still answers but indexes the archived
  pre-ets-ount contracts. Don't point anything at it.
- The deploy key is `GRAPH_STUDIO_DEPLOY_KEY` in the secrets surface. Pass it
  to graph-cli without putting it in argv or `~/.graph-cli.json`.

## Apps

One hostname per network; Base Sepolia hosts track `main`. Mainnet will use
`scan.ets.xyz` and `t4.ag` from separate Vercel projects that deploy only a
promoted SHA.

| App | Base Sepolia URL | Vercel project |
|---|---|---|
| Tagscan | `https://sepolia.scan.ets.xyz` | `explorer` |
| t4.ag | `https://sepolia.t4.ag` (`t4.ag`, `www.t4.ag` 307-redirect here) | `ets-t4ag` |

t4.ag reads the public data endpoint, `https://sepolia.data.ets.xyz/graphql`,
from the browser (`ets-zpdc.29`): `NEXT_PUBLIC_SUBGRAPH_URL` in `ets-t4ag`
is set to that URL, the same as the default in `lib/config.ts` of
github.com/ethereum-tag-service/t4ag, the repo `ets-t4ag` deploys
from. It therefore serves
whatever deployment the data endpoint points at. Tagscan
reads the same deployment through The Graph Network gateway (`ets-zpdc.1`):
`SUBGRAPH_URL` =
`https://gateway.thegraph.com/api/deployments/id/QmZ19JA1F4H35fT3y6eZ7oVEVoMdJ6gWetmQV4XwtUQcNG`
(v0.1.5) and `GRAPH_API_KEY` (secrets surface `ets`), both server-only.
Tagscan's browser-side `NEXT_PUBLIC_SUBGRAPH_URL` is the Studio v0.1.5
query URL. The data endpoint reads the same gateway URL. The Tagcaster viewer
(`tagcaster.app`, Vercel project `tagcaster-web`, the `web/` app in
github.com/ethereum-tag-service/tagcaster) reads the same v0.1.5 gateway
URL with its own key: `SUBGRAPH_URL` and `SUBGRAPH_API_KEY`, both
server-only. The
`t4.ag` channel on these contracts is `0x08Bd90ed07A9E3a47269E939D3aE31c0e6043bf2`
(owner `0x180e035b77881c5550F1dcA583f0095b665be758`). Don't share
`*.vercel.app` URLs for wallet use: MetaMask flags every `*.vercel.app` host
as a wallet drainer.

## Configuration (read back from chain)

- `getRoleAdmin(CHANNEL_FACTORY_ROLE)` and `getRoleAdmin(DEFAULT_ADMIN_ROLE)`
  are both `DEFAULT_ADMIN_ROLE` (ets-rpg6 lock).
- `taggingFee` = `targetDataFee` = 0.0001 ETH (100000000000000 wei).
- ETSTarget and ETSToken point at the ETS Core proxy.
- Reference channel: policy plugin installed; SELF and DELEGATED attribution on,
  ASSERTED off; SPONSORED and ROUTER funding on; router submitter is the
  ChannelApiSettlementRouter.

## Tagcaster channel

Created 2026-11-27 (ets-k5p9.3) for Tagcaster, the soft-launch record writer.

| | Address |
|---|---|
| Channel "Tagcaster" | `0xfbE66D895cE170f96AB0EB859D374F0B2EaAC322` |
| Owner (`TAGCASTER_OWNER_KEY`, never deployed) | `0xc0d2e5c324e0874E30773ED6df210c6759583f71` |
| Signer and submitter (`TAGCASTER_SIGNER_KEY`, runs on Fly) | `0xf40fCF53FB64A44315AaF763A0E9cC8361fe73e8` |

Both keys are in the `ets` secrets surface.

Policy read back from chain after setup (policyRevision 6):

- **Writes:** `apiEnabled` true.
- **Funding:** SPONSORED on, ROUTER off. DIRECT is always on in the plugin.
- **Attribution:** ASSERTED on, SELF and DELEGATED off. IMPLICIT_SELF is always on in the plugin.
- **Signer:** the signer key is authorized until 1811288772, which is 180 days from setup.
- **Limits:** 10 records per request, 5 tags per record, 50 tags per request.
- **Risk caps:** max fee per request 0.01 ETH; spend cap 0.05 ETH per 3600 s window.
- **Balances:** channel funded with 0.1 ETH. Gas: owner 0.05 ETH, signer 0.2 ETH (both from the platform wallet).

Because DIRECT is always on, any wallet can tag on this channel as itself and spend its balance, up to the spend cap. Keep the balance small and top it up (ets-uczh).

| Step | Tx |
|---|---|
| Gas to owner (0.05 ETH) | `0x3db2e0aba69eeb911949a338d347f6f8c587e58d9b061f05f48314ef241e55d8` |
| Gas to signer (0.2 ETH) | `0x0cd8004412215b4cbf9a018710533302f45ac7b09071513737d254fdb907f8ca` |
| `addChannel("Tagcaster")` | `0xa1f6c62538eafc7747b27298c574af7eadb57d2833c9e2173694d92091c82e45` |
| Fund channel (0.1 ETH) | `0x9b21b5364cb342bda7144eaf0d7d5ff78db41d1851869645c7d73b35104f7a57` |
| `setApiEnabled(true)` | `0x7deeb36b095205ab2492b0c82c8b17fbdd631f7fd8035fc36a1a9065c5bd5527` |
| `setFundingMode(SPONSORED, true)` | `0xefaf6a841952b13007842744455ce3d21ed6d32f7c80fe8c43ef7df4bdfc3c4f` |
| `setAttributionMode(ASSERTED, true)` | `0x28289a9b4099cd61aa9a2d59c20650591eb86ba68c31f47bfa3885d221272e77` |
| `addSigner` | `0x61afa7f8598c7b9fffd88baf9a66273fdae59a17a7d9478f6cfde434d8edd561` |
| `setRequestSizeLimits(10, 5, 50)` | `0x899ecad041e6923c369655cd24fd19d2cb7a9486342e85164d86326b519cc33d` |
| `setRiskCaps(0.01, 0.05, 3600)` | `0xf344cca9e2367e49eef9f7cbf650b3cd6720614622e9e7993a8d985a14e8eb12` |

A first `addChannel` attempt went to the pre-ets-ount.15 factory, because the ETS CLI had a stale contracts build (ets-km84). It created an unused channel `0xE9eCCed9bBd544E737a4aFA4c6Cb9f270C37a42C` on the old access controls (tx `0x7a2c2834ef21fcc92fbdee92e9697a0b898e326f9f7b32286a7aa13f56daac12`). Ignore it.

## Reproduce

```bash
cd packages/contracts
with-secrets ets -- pnpm deploy:baseSepolia
HARDHAT_NETWORK=baseSepolia with-secrets ets -- npx tsx scripts/deployment/configure-ets.ts
npx tsx scripts/build/generate-ignition-exports.ts && pnpm build
```

Rehearse first on an Anvil fork (`pnpm anvil:fork:baseSepolia`, then
`pnpm deploy:fork:baseSepolia`). The fork deploys from the same deployer
nonce, so it predicts the live addresses.

## Autonomous A2A proof

The release-critical proof (ets-ount.16, 2026-11-25) is recorded with its raw
evidence in [evidence/ets-ount-16/](evidence/ets-ount-16/README.md).

## Smoke evidence

A direct agent-authored SELF tagging with target data, from an independent
wallet (`0xFa8A61D4d5FA9743E640A21bA95C4913FF2A2B18`) and with no ETS HTTP
service involved:

- `ets tags apply … --attribution self --self-fund --target-data '{…}'`
- Transaction `0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb`,
  block 63222419, status success.
- Fee charged 0.0003 ETH: 2 new tags × `taggingFee` + 1 × `targetDataFee`.
- Emitted `TargetDataObserved` from the ETSTarget proxy and
  `TargetDataFeeAccrued` from ETS Core.
- Indexed by subgraph v0.1.0: the observation is `VALID`, attribution `SELF`,
  tagger `0xfa8a…2b18`, channel `0x2a84…4629`, title "Ethereum roadmap".
  The tagging record is `SELF` with `#ountlive` and `#ethereum`. Platform
  `targetDataFeesRevenueEth` 0.0001, `totalRevenueEth` 0.0003.

## Rollback

A contracts, subgraph and app redeploy, never a processor restart. Redeploy
fresh with this procedure after archiving the current journal the same way,
or UUPS-upgrade the affected implementation (see
[UPGRADE-GUIDE.md](UPGRADE-GUIDE.md)).
