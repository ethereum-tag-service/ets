import { type ChannelApiDiscoveryConfig, buildChannelApiPublicUrl } from "./config.js";
import type { ChannelApiDiscoveryAuth, ChannelApiDiscoveryRoute } from "./registry.js";

function compareRoutes(left: ChannelApiDiscoveryRoute, right: ChannelApiDiscoveryRoute): number {
  const pathOrder = left.path.localeCompare(right.path);
  if (pathOrder !== 0) return pathOrder;
  return left.method.localeCompare(right.method);
}

function escapeMarkdownTableCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function formatAuth(auth: ChannelApiDiscoveryAuth): string {
  switch (auth) {
    case "none":
      return "None";
    case "idempotency-key":
      return "`X-Idempotency-Key` for submitted work";
    case "router-attestation":
      return "Router transaction attestation";
    case "signed-request":
      return "Signed ETS request envelope";
  }
}

function formatPrice(route: ChannelApiDiscoveryRoute, config: ChannelApiDiscoveryConfig): string {
  if (!route.x402) return "No x402 price";
  return `$${config.priceUsd} USD via x402 exact on ${config.network}; payTo \`${config.payTo}\``;
}

function buildEndpointInventory(
  routes: readonly ChannelApiDiscoveryRoute[],
  config: ChannelApiDiscoveryConfig,
): string[] {
  return [
    "| Method | Path | Purpose | Auth | Price |",
    "| --- | --- | --- | --- | --- |",
    ...[...routes].sort(compareRoutes).map((route) => {
      const cells = [
        route.method,
        `\`${route.path}\``,
        escapeMarkdownTableCell(route.summary),
        escapeMarkdownTableCell(formatAuth(route.auth)),
        escapeMarkdownTableCell(formatPrice(route, config)),
      ];
      return `| ${cells.join(" | ")} |`;
    }),
  ];
}

export function buildLlmsTxt(routes: readonly ChannelApiDiscoveryRoute[], config: ChannelApiDiscoveryConfig): string {
  const openApiUrl = buildChannelApiPublicUrl(config, "/openapi.json");
  const x402Url = buildChannelApiPublicUrl(config, "/.well-known/x402");
  const channelListUrl = buildChannelApiPublicUrl(config, "/channels");
  const txPlanPath = "/channels/{channelRef}/tx-plan";
  const tagPath = "/channels/{channelRef}/tag";

  const lines = [
    `# ${config.serviceTitle}`,
    "",
    config.serviceDescription,
    "",
    "## Discovery",
    `- OpenAPI JSON: ${openApiUrl}`,
    `- x402 discovery: ${x402Url}`,
    "",
    "## Endpoints",
    ...buildEndpointInventory(routes, config),
    "",
    "## Agent Flow",
    `1. List channels with \`GET ${channelListUrl}\` or use a known channel ref.`,
    "2. Read `GET /channels/{channelRef}/capabilities` before writes; channel policy and funding modes are channel-specific.",
    `3. For router-funded writes, call \`POST ${txPlanPath}\` to get the payer intent template, request-specific \`swapPath\`, \`swapPathHash\`, and USDC ceiling.`,
    `4. Submit the write with \`POST ${tagPath}\` after satisfying the selected funding mode.`,
    "",
    "## Payments",
    `- Advertised x402 scope: exact scheme on ${config.network}. No MPP or Tempo resources are emitted in v1.`,
    `- Payable routes advertise a fixed $${config.priceUsd} USD price.`,
    "- ETS settlement is router-mediated: do not treat `payTo` as a direct USDC recipient. Use `tx-plan` output for the actual router settlement inputs.",
    "- Payers or broadcasters still need native ETH for gas; no paymaster or relay is advertised.",
    "- Cold probes to the tag route can receive HTTP 402 payment metadata before submitted-work idempotency checks.",
  ];

  return `${lines.join("\n")}\n`;
}
