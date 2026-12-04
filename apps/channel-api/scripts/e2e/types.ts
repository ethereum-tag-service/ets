import type { AttributionMode, HexAddress } from "@ethereum-tag-service/channel-api-types";
import type { Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

export type Phase = "config" | "discovery" | "quote" | "signing" | "submission" | "confirmation" | "indexing";
export type ScenarioOutcome = "passed" | "failed" | "skipped";
export type SponsoredMode = "asserted" | "delegated" | "self";
export type E2EProfile = "launch" | "extended";

export interface StepRecord {
  name: string;
  phase: Phase;
  status: "ok" | "failed" | "skipped";
  elapsedMs: number;
  channel?: HexAddress;
  policyRevision?: string;
  attributionMode?: AttributionMode;
  sponsor?: {
    gasSponsor?: HexAddress;
    feeSponsor?: HexAddress;
    settlementPayer?: HexAddress;
    effectiveSponsor?: HexAddress;
  };
  operationId?: string;
  requestHash?: Hex;
  txHash?: Hex;
  finalityStatus?: string;
  errorCode?: string;
}

export interface ScenarioRecord {
  name: string;
  outcome: ScenarioOutcome;
  elapsedMs: number;
  steps: StepRecord[];
}

export interface E2EReport {
  generatedAt: string;
  environment: "baseSepolia";
  profile: E2EProfile;
  channelRef: string;
  channelId?: HexAddress;
  apiBaseUrl: string;
  scenarios: ScenarioRecord[];
  summary: {
    passed: number;
    failed: number;
    skipped: number;
  };
}

export interface Config {
  profile: E2EProfile;
  apiBaseUrl: string;
  channelRef: string;
  deadlineSeconds: number;
  finalityTimeoutMs: number;
  maxTotalFeeWei?: string;
  pollMs: number;
  reportDir: string;
  rpcUrl: string;
  skipRouter: boolean;
  usdcDomainName: string;
  usdcDomainVersion: string;
}

export interface Accounts {
  authorizedSigner: PrivateKeyAccount;
  routerPayer: PrivateKeyAccount;
  routerSubmitter: PrivateKeyAccount;
  tagger: PrivateKeyAccount;
}
