import type { ChannelCapabilities } from "@ethereum-tag-service/channel-api-types";
import { isAddressEqual, zeroAddress } from "viem";
import { BASE_SEPOLIA_CHAIN_ID } from "./constants.ts";
import type { E2EContext } from "./context.ts";
import { apiGet } from "./http.ts";
import { recordStep } from "./report.ts";
import type { ScenarioRecord } from "./types.ts";

export async function runConfigProbe(context: E2EContext): Promise<ChannelCapabilities> {
  const scenario: ScenarioRecord = { elapsedMs: 0, name: "config-probe", outcome: "passed", steps: [] };
  const startedAt = Date.now();
  context.report.scenarios.push(scenario);
  try {
    await recordStep(scenario, "rpc chain id", "config", async () => {
      const id = await context.publicClient.getChainId();
      if (id !== BASE_SEPOLIA_CHAIN_ID) {
        throw new Error(`Expected Base Sepolia chain id ${BASE_SEPOLIA_CHAIN_ID}; got ${id}`);
      }
      return {};
    });

    const capabilities = await recordStep(scenario, "channel capabilities", "config", async () => {
      const body = await currentCapabilities(context);
      if (!body.apiEnabled) throw new Error("Channel API is not enabled for the configured channel.");
      if (!body.fundingModes.sponsored.enabled) throw new Error("Sponsored funding is not enabled.");
      if (!context.config.skipRouter && !body.fundingModes.router.enabled) {
        throw new Error("Router funding is not enabled.");
      }
      if (!context.config.skipRouter && isAddressEqual(body.fundingModes.router.routerAddress, zeroAddress)) {
        throw new Error("Router address is not configured.");
      }
      return {
        channel: body.channelId,
        policyRevision: body.policyRevision,
        result: body,
      };
    });

    scenario.elapsedMs = Date.now() - startedAt;
    return capabilities;
  } catch (error) {
    scenario.outcome = "failed";
    scenario.elapsedMs = Date.now() - startedAt;
    throw error;
  }
}

export async function currentCapabilities(context: E2EContext): Promise<ChannelCapabilities> {
  return await apiGet<ChannelCapabilities>(
    context.config,
    `/channels/${encodeURIComponent(context.config.channelRef)}/capabilities`,
  );
}
