# Channel API x402 Discovery Runbook

## Mainnet Launch Checklist

- Set `CHANNEL_API_PUBLIC_BASE_URL` to the public HTTPS origin that agents should call. Do not use localhost, private DNS, or staging hosts for production.
- Set `CHANNEL_API_DISCOVERY_PAY_TO` to the Base mainnet `ChannelApiSettlementRouter` address. The zero address and Base Sepolia fallback router are launch blockers.
- Set `CHANNEL_API_DISCOVERY_PRICE_USD` to the reviewed production price. The default `0.02` placeholder is rejected in production-like environments.
- Set `CHAIN_ID=8453` for production. `84532` is only for non-production Base Sepolia validation.
- Verify `GET /.well-known/x402` and `GET /openapi.json` advertise the same network, `payTo`, price, and route set.

## Alerts

- x402 validator failure: compare the smoke artifact `channel-api-discovery-summary.json` with the deployed env vars, then rerun smoke after fixing config.
- Wrong `payTo` or network advertised: stop registration, rotate the discovery env var, restart Channel API, and confirm the metrics counter `channel_api_discovery_requests_total` returns `validation_outcome="ok"`.
- x402scan registration drift: regenerate discovery artifacts from production, compare resource URLs and payment metadata, then update registration only after CI/smoke passes.
- Repeated direct transfers to the SettlementRouter: notify ops that a bare USDC transfer is not settlement. Agents must call `/channels/{channelRef}/tx-plan`, sign the returned templates, and broadcast `executeWithUSDC`.

## Evidence Hygiene

- Store sanitized discovery JSON and the summary artifact only. Do not include `X-Payment`, `PAYMENT-*`, EIP-3009 authorizations, raw signatures, private keys, or request bodies in smoke evidence.
- 402 responses carrying request-specific router metadata must be served with `Cache-Control: no-store`.

