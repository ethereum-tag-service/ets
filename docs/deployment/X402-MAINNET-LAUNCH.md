<!-- last-reviewed: 2026-05-17 -->
# x402 Mainnet Launch

This runbook captures the production artifacts and decisions needed to list the ETS Channel API on x402scan when Channel API deploys to Base mainnet.

Scope: preparation only. Do not submit the x402scan registration until the Base mainnet Channel API is live, the SettlementRouter address is final, and the validator artifacts below pass against the public production origin.

## Current Compatibility Decision

ETS currently emits the AgentCash-compatible x402 v2 discovery shape used by the Channel API validation gate:

- Base mainnet is emitted as `network: "base"`; Base Sepolia is emitted as `network: "base-sepolia"`.
- Current Coinbase/x402 docs describe CAIP-2 identifiers for v2, including `eip155:8453` for Base mainnet and `eip155:84532` for Base Sepolia.
- Do not silently change the emitted network identifier at registration time. Re-run the validator, confirm the latest x402scan requirement, then either register with the current AgentCash-compatible output or create a follow-up change to migrate the emitted network field to CAIP-2.

Launch blocker: a reviewed decision must be attached to the release checklist with the exact validator output and the x402scan requirement observed on launch day.

## Registration Inputs

| Input | Launch value | Source of truth | Owner |
| --- | --- | --- | --- |
| API origin | `https://api.ets.xyz` unless production routing chooses another host | Public DNS and production Channel API deployment | ETS ops |
| Registration URL | `https://www.x402scan.com/resources/register` | x402scan public page, re-open in a browser on launch day | ETS ops |
| EVM payee | Base mainnet `ChannelApiSettlementRouter` address | `CHANNEL_API_DISCOVERY_PAY_TO` or `CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS` | Contracts + Channel API ops |
| Network | Base mainnet, chain ID `8453` | `CHAIN_ID=8453`; emitted x402 network decision above | Channel API ops |
| Price | Reviewed production USD price, not the default `0.02` placeholder | `CHANNEL_API_DISCOVERY_PRICE_USD` | Product + protocol owner |
| OpenAPI | `GET https://api.ets.xyz/openapi.json` | Channel API discovery route | Channel API ops |
| x402 metadata | `GET https://api.ets.xyz/.well-known/x402` | Channel API discovery route | Channel API ops |
| Payable endpoint | `POST https://api.ets.xyz/channels/ETSChannel/tag` | Channel API route registry | Channel API ops |
| CDP facilitator | CDP hosted facilitator for mainnet | Coinbase Developer Platform project | ETS ops |

## Mainnet Env Inventory

Set these in the production Channel API runtime. Store secret values only in the production secret manager/runtime secret store, never in Git, CI logs, or smoke artifacts.

### Required Runtime

| Env var | Production value | Secret? | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | `production` | No | Enables production logger/runtime behavior. |
| `CHANNEL_API_ENV` | `production` | No | Production validation rejects staging/test public hostnames. |
| `CHANNEL_API_ENABLED` | `true` | No | Required for write routes and config validation. |
| `CHANNEL_API_HOST` | Platform binding, often `0.0.0.0` | No | Internal listener only. |
| `CHANNEL_API_PORT` | Platform port, default `3001` | No | Must match health checks and proxy routing. |
| `CHAIN_ID` | `8453` | No | Base mainnet. |
| `CHANNEL_API_RPC_URL` or `RPC_URL` | Base mainnet RPC URL | Yes | Prefer provider secret; readiness checks compare RPC chain ID. |
| `CHANNEL_API_POSTGRES_URL` | Production Channel API Postgres URL | Yes | Required when enabled. |
| `CHANNEL_API_POSTGRES_SCHEMA` | `channel_api` unless changed | No | Must have migrations applied before traffic. |
| `CHANNEL_API_REDIS_URL` | Production Redis URL | Yes | Required by production readiness checks. |

### Discovery and Registration

| Env var | Production value | Secret? | Notes |
| --- | --- | --- | --- |
| `CHANNEL_API_PUBLIC_BASE_URL` | `https://api.ets.xyz` or final HTTPS origin | No | Must be public, HTTPS, non-staging, non-private. |
| `CHANNEL_API_PUBLIC_BASE_PATH` | Empty unless deployed behind a path prefix | No | Controls advertised URLs. |
| `CHANNEL_API_DISCOVERY_DEFAULT_CHANNEL_REF` | `ETSChannel` | No | Used by `/llms.txt`, x402 resources, and smoke gates. |
| `CHANNEL_API_DISCOVERY_PAY_TO` | Base mainnet SettlementRouter address | No | Preferred explicit x402 payee. Must be non-zero and mainnet. |
| `CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS` | Same SettlementRouter address | No | Fallback and capabilities metadata source. |
| `CHANNEL_API_SETTLEMENT_USDC_ADDRESS` | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | No | Base mainnet USDC; override only if deployment exports are missing. |
| `CHANNEL_API_DISCOVERY_PRICE_USD` | Reviewed production price | No | Default `0.02` is rejected in production-like config. |
| `CHANNEL_API_DISCOVERY_SERVICE_TITLE` | `ETS Channel API` unless product changes it | No | Optional metadata override. |
| `CHANNEL_API_DISCOVERY_SERVICE_DESCRIPTION` | Production service description | No | Optional metadata override. |
| `CHANNEL_API_DISCOVERY_SERVICE_INSTRUCTIONS` | Agent instructions for discovery docs | No | Optional metadata override. |
| `CHANNEL_API_DISCOVERY_SERVICE_VERSION` | Release version | No | Optional metadata override. |
| `CHANNEL_API_TEST_FAUCET_URL` | Unset | No | Testnet-only capability hint; do not advertise on mainnet. |

### Router Planning

| Env var | Production value | Secret? | Notes |
| --- | --- | --- | --- |
| `CHANNEL_API_ROUTER_ENABLED` | `true` | No | x402 discovery assumes router-mediated settlement. |
| `CHANNEL_API_SPONSORED_ENABLED` | Reviewed launch policy | No | Set intentionally; document final policy in release notes. |
| `CHANNEL_API_WRITE_FROZEN` | `false` for launch, `true` for emergency freeze | No | Freeze stops writes without changing discovery docs. |
| `CHANNEL_API_WAIT_FOR_INDEX_DEFAULT` | Reviewed launch default | No | Controls synchronous indexing wait behavior. |
| `CHANNEL_API_FINALITY_DEPTH_BASE_MAINNET` | Production finality depth, default `12` | No | Required for finality tracking. |
| `CHANNEL_API_USDC_SLIPPAGE_BPS_BASE_MAINNET` | Production slippage bps, default `100` | No | Used by `/tx-plan` router quotes. |
| `CHANNEL_API_UNISWAP_V3_QUOTER_V2_ADDRESS` | Optional override | No | Use only if Base mainnet default must be overridden. |
| `CHANNEL_API_SETTLEMENT_SWAP_PATH` | Optional override | No | Default mainnet path is exported by contracts package. |
| `CHANNEL_API_SETTLEMENT_SWAP_PATH_HASH` | Optional override | No | Must match `keccak256(CHANNEL_API_SETTLEMENT_SWAP_PATH)`. |
| `CHANNEL_API_ACCESS_CONTROLS_ADDRESS` | Optional override | No | Prefer deployment exports; override only for emergency config. |

### Signers and Ops

| Env var | Production value | Secret? | Notes |
| --- | --- | --- | --- |
| `CHANNEL_API_SUBMITTER_SIGNER_KIND` | `kms` or `hsm` | No | Production must not rely on raw mounted private keys. |
| `CHANNEL_API_SUBMITTER_SIGNER_REF` | Secret-manager/KMS key reference | No | Required unless `ETS_CHANNEL_API_KEY` is used for a controlled fallback. |
| `CHANNEL_API_SUBMITTER_SIGNER_REGION` | Signer region | No | Required by remote signer implementation. |
| `CHANNEL_API_TREASURY_SIGNER_KIND` | `kms` or `hsm` | No | Funds submitter balances and top-ups. |
| `CHANNEL_API_TREASURY_SIGNER_REF` | Secret-manager/KMS key reference | No | Required unless `ETS_CHANNEL_API_TREASURY_KEY` is used for a controlled fallback. |
| `CHANNEL_API_TREASURY_SIGNER_REGION` | Signer region | No | Required by remote signer implementation. |
| `ETS_CHANNEL_API_KEY` | Emergency/local fallback only | Yes | Do not use as the normal production posture. |
| `ETS_CHANNEL_API_TREASURY_KEY` | Emergency/local fallback only | Yes | Do not use as the normal production posture. |
| `LOG_LEVEL` | `info` unless incident debugging | No | Logging redacts payment/signature keys, but avoid debug in launch smoke. |
| `CHANNEL_API_OTEL_SERVICE_NAME` | `channel-api` | No | Optional. |
| `CHANNEL_API_OTEL_EXPORTER_OTLP_ENDPOINT` | Production OTEL endpoint | Maybe | Treat as secret if the URL embeds credentials. |
| `CHANNEL_API_OTEL_EXPORTER_OTLP_HEADERS` | OTEL auth headers | Yes | Store as runtime secret only. |

### CDP Facilitator

| Env var / record | Production value | Secret? | Notes |
| --- | --- | --- | --- |
| `CDP_API_KEY_ID` | CDP Secret API key ID | Yes | Required for CDP mainnet facilitator integration. |
| `CDP_API_KEY_SECRET` | CDP Secret API key secret | Yes | Required for CDP mainnet facilitator integration. |
| Facilitator URL | `https://api.cdp.coinbase.com/platform/v2/x402` | No | Current CDP mainnet x402 facilitator endpoint. |
| CDP project owner | ETS ops-owned CDP project | No | Must be reachable by launch operator and backup approver. |
| CDP billing owner | ETS ops/product owner | No | Confirm free tier/usage pricing before launch traffic. |

Secret-manager location decision:

- Human vault: `ETS / Production / Channel API / x402 CDP Facilitator`.
- Runtime secrets: production Channel API app secrets with exact env names above.
- KMS/HSM refs: `ETS / Production / Channel API / Submitter Signer` and `ETS / Production / Channel API / Treasury Signer`, mirrored into runtime as `CHANNEL_API_*_SIGNER_REF` values.
- Verification command must prove presence by metadata only, for example `flyctl secrets list --app <channel-api-production-app>` or equivalent platform command. Do not print values.

## Ownership Proof Strategy

Use both domain and operator proofs when x402scan supports them, but keep the contract payee reality explicit:

1. Domain proof is primary. Add the x402scan challenge as a DNS TXT record on the production API host, for example `_x402.api.ets.xyz`.
2. Address/operator proof is secondary. The x402 `payTo` is the SettlementRouter contract, so no one can sign directly as `payTo`. If a signed payload is requested, sign with the Base mainnet deployer/admin EOA that owns or administers the SettlementRouter and attach the contract deployment/admin evidence.
3. `/.well-known/x402` currently publishes `ownershipProofs: []`. Do not invent a proof shape in that document unless x402scan provides a concrete format and the validator accepts it.
4. Store proof evidence as sanitized launch artifacts: DNS TXT query output, signed challenge text, signer address, transaction/admin role link, and x402scan submission receipt. Do not store private keys, signatures tied to reusable auth flows, or raw payment payloads.

## Domain and DNS

Launch requires:

- A public HTTPS Channel API origin, expected `https://api.ets.xyz`.
- DNS control for the API host and TXT proof host.
- TLS certificate active before registration.
- Proxy path reviewed. If the service is mounted below a prefix, set `CHANNEL_API_PUBLIC_BASE_PATH` and verify all discovery URLs include it.
- No staging, local, private, or test hostname in any `/.well-known/x402`, `/openapi.json`, `/llms.txt`, or 402 response.

DNS records to prepare:

| Record | Purpose | Status |
| --- | --- | --- |
| `api.ets.xyz` | Production Channel API origin | Confirm provider and target on launch day. |
| `_x402.api.ets.xyz` TXT | x402scan domain ownership challenge | Add after x402scan gives the challenge. |

## Launch-Day Runbook

1. Re-open `https://www.x402scan.com/resources/register` in a browser and confirm the current required fields. The page was reachable on 2026-05-17 but did not expose a crawlable form to automated fetches.
2. Re-check current x402/CDP docs for mainnet facilitator URL, network identifier format, and required payment metadata.
3. Deploy Channel API contracts to Base mainnet and record the final `ChannelApiSettlementRouter`.
4. Configure production Channel API runtime with the env inventory above. Use only secret-manager references or runtime secrets for secret values.
5. Confirm config fail-closed behavior before traffic: missing public base URL, zero payTo, default price, or non-mainnet production chain must prevent startup.
6. Deploy or restart the production Channel API.
7. Verify health and readiness:
   ```bash
   curl -fsS https://api.ets.xyz/healthz
   curl -fsS https://api.ets.xyz/readyz
   ```
8. Capture sanitized discovery artifacts:
   ```bash
   mkdir -p /tmp/ets-x402-mainnet
   curl -fsS https://api.ets.xyz/.well-known/x402 > /tmp/ets-x402-mainnet/x402.json
   curl -fsS https://api.ets.xyz/openapi.json > /tmp/ets-x402-mainnet/openapi.json
   curl -fsS https://api.ets.xyz/llms.txt > /tmp/ets-x402-mainnet/llms.txt
   ```
9. Validate required metadata:
   ```bash
   jq -e '.resources[] | select(test("https://api.ets.xyz/channels/ETSChannel/tag"))' /tmp/ets-x402-mainnet/x402.json
   jq -e '.paths["/channels/{channelRef}/tag"].post["x-payment-info"]' /tmp/ets-x402-mainnet/openapi.json
   jq -e '.paths["/channels/{channelRef}/tag"].post.responses["402"]' /tmp/ets-x402-mainnet/openapi.json
   ```
10. Confirm the documents advertise Base mainnet only: final SettlementRouter payTo, reviewed price, no Base Sepolia router, no staging host, no `base-sepolia`, no MPP/Tempo.
11. Run the discovery validator against the origin and the payable endpoint:
   ```bash
   CHANNEL_API_DISCOVERY_CHECK_URL=https://api.ets.xyz \
     CHANNEL_API_DISCOVERY_CHECK_CHANNEL_REF=ETSChannel \
     pnpm --filter @ethereum-tag-service/channel-api discovery:check
   ```
12. Probe the cold 402 response and preserve sanitized header/body parity evidence:
   ```bash
   curl -i -X POST https://api.ets.xyz/channels/ETSChannel/tag \
     -H 'content-type: application/json' \
     -H 'idempotency-key: launch-smoke-do-not-reuse' \
     --data '{"tag":"#launch-smoke","targetUrl":"https://ets.xyz/"}' \
     > /tmp/ets-x402-mainnet/tag-402.raw
   ```
   Redact any `PAYMENT-*`, `X-PAYMENT*`, authorization, signature, private-key, or request-body values before retaining the file.
13. Add the DNS TXT ownership challenge if x402scan requires one. Verify with `dig TXT _x402.api.ets.xyz`.
14. If signed ownership is required, sign only the x402scan challenge with the approved admin/operator EOA and store the public proof evidence.
15. Submit the x402scan registration form with the production API origin, payee address, CDP/facilitator details, and ownership proofs.
16. Re-run the validator after submission and after any x402scan crawler update.
17. Watch metrics and logs for:
   - `channel_api_discovery_requests_total` with successful validation outcome.
   - HTTP 402 responses carrying `Cache-Control: no-store`.
   - No raw payment/signature/auth fields in logs or smoke artifacts.
18. Roll back registration or freeze writes if discovery advertises the wrong payTo, wrong network, wrong price, stale staging host, or validator output changes from pass to fail.

## Evidence Package

Keep the evidence outside Git unless it is explicitly sanitized and approved for a release artifact. Required package:

- `x402.json` from `/.well-known/x402`.
- `openapi.json` from `/openapi.json`.
- `llms.txt`.
- AgentCash `discover` validator output.
- AgentCash `check` validator output for `/channels/ETSChannel/tag`.
- Sanitized 402 response header/body parity proof.
- `dig TXT _x402.api.ets.xyz` output, if DNS ownership proof is used.
- Signed challenge public proof, if requested.
- x402scan submission receipt or screenshot.
- Final reviewed values: API origin, `payTo`, price, network identifier decision, SettlementRouter deployment transaction.

## Stop Conditions

Do not submit or keep the x402scan registration live if any of these are true:

- `CHANNEL_API_PUBLIC_BASE_URL` is missing, non-HTTPS, staging, local, private, or not the final production domain.
- `CHAIN_ID` is not `8453`.
- `CHANNEL_API_DISCOVERY_PAY_TO` is zero, a Base Sepolia router, or not the final Base mainnet SettlementRouter.
- `CHANNEL_API_DISCOVERY_PRICE_USD` is the default `0.02` placeholder or has not been reviewed.
- `/openapi.json`, `/.well-known/x402`, `/llms.txt`, and the live 402 response disagree on origin, payTo, route, network, or price.
- CDP facilitator credentials are missing from the production secret store.
- Any evidence file includes private keys, raw authorization payloads, reusable signatures, or raw request bodies.

## References

- x402scan registration page: https://www.x402scan.com/resources/register
- CDP x402 network support: https://docs.cdp.coinbase.com/x402/network-support
- CDP x402 facilitator: https://docs.cdp.coinbase.com/x402/core-concepts/facilitator
- CDP x402 v1 to v2 migration guide: https://docs.cdp.coinbase.com/x402/migration-guide
- Channel API discovery runbook: ../../apps/channel-api/runbooks/x402-discovery.md
- Captured AgentCash shape reference: `apps/channel-api/src/discovery/__fixtures__/x402-canonical-shapes.md`
