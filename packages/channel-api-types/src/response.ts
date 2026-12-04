import { z } from "zod";
import {
  attributionModeSchema,
  channelApiErrorCodeSchema,
  finalityStatusSchema,
  fundingModeSchema,
  indexStatusSchema,
  operationKindSchema,
  operationStatusSchema,
  provenanceTierSchema,
  tagResponseStatusSchema,
} from "./enums.js";
import {
  decimalStringSchema,
  hex32Schema,
  hexAddressSchema,
  hexSchema,
  isoDateTimeSchema,
  requestIdSchema,
  timestampSchema,
} from "./primitives.js";
import { authorizedTagRequestSchema, routerExecutionIntentSchema, tagExecutionPayloadSchema } from "./request.js";

export const quoteSummarySchema = z.object({
  protocolFeeWei: decimalStringSchema,
  pluginFeeWei: decimalStringSchema,
  totalFeeWei: decimalStringSchema,
  maxTotalFeeWei: decimalStringSchema,
  tagCount: z.number().int().nonnegative(),
  recordCount: z.number().int().nonnegative(),
});

export const finalityInfoSchema = z.object({
  status: finalityStatusSchema,
  confirmationDepth: z.number().int().nonnegative(),
  observedBlockNumber: z.number().int().nonnegative().optional(),
});

export const indexInfoSchema = z.object({
  status: indexStatusSchema,
});

export const sponsorInfoSchema = z.object({
  gasSponsor: hexAddressSchema.optional(),
  feeSponsor: hexAddressSchema.optional(),
  settlementPayer: hexAddressSchema.optional(),
  effectiveSponsor: hexAddressSchema.optional(),
});

export const channelTestFaucetSchema = z.object({
  type: z.literal("circle-testnet"),
  url: z.string().url(),
  note: z.string().min(1),
});

export const channelCapabilitiesSchema = z.object({
  channelId: hexAddressSchema,
  channelName: z.string(),
  apiEnabled: z.boolean(),
  policyRevision: decimalStringSchema,
  fundingModes: z.object({
    router: z.object({
      enabled: z.boolean(),
      routerAddress: hexAddressSchema,
      activeSubmitterCount: z.number().int().nonnegative(),
      usdc: hexAddressSchema,
      chainId: z.number().int().positive(),
      testFaucet: channelTestFaucetSchema.optional(),
    }),
    sponsored: z.object({
      enabled: z.boolean(),
      authorizedSignerCount: z.number().int().nonnegative(),
      channelEthBalanceWei: decimalStringSchema,
    }),
  }),
  attribution: z.object({
    accepted: z.array(attributionModeSchema),
    provenanceTier: provenanceTierSchema,
  }),
  limits: z.object({
    maxRecordsPerRequest: z.number().int().nonnegative(),
    maxTagsPerRecord: z.number().int().nonnegative(),
    maxTagsPerRequest: z.number().int().nonnegative(),
  }),
  risk: z.object({
    maxFeePerRequestWei: decimalStringSchema,
    spendCapPerWindowWei: decimalStringSchema,
    windowSec: z.number().int().nonnegative(),
    spentInWindowWei: decimalStringSchema,
  }),
  finality: z.object({
    confirmationDepth: z.number().int().nonnegative(),
  }),
  onchain: z.object({
    policyPlugin: hexAddressSchema,
    pluginVersion: z.string(),
    readBlockNumber: z.number().int().nonnegative(),
  }),
});

export const quoteResponseSchema = z.object({
  requestId: requestIdSchema,
  channelId: hexAddressSchema,
  requestHash: hex32Schema,
  policyRevision: decimalStringSchema,
  quoteExpiresAt: isoDateTimeSchema,
  quote: quoteSummarySchema,
});

export const txPlanResponseSchema = z.object({
  requestId: requestIdSchema,
  operationId: requestIdSchema,
  status: z.literal("planned"),
  request: authorizedTagRequestSchema,
  payload: tagExecutionPayloadSchema,
  requestHash: hex32Schema,
  policyRevision: decimalStringSchema,
  quoteExpiresAt: isoDateTimeSchema,
  planExpiresAt: isoDateTimeSchema,
  quote: quoteSummarySchema,
  router: z.object({
    address: hexAddressSchema,
    usdc: hexAddressSchema,
    weth: hexAddressSchema,
    swapVenue: z.literal("uniswap-v3-exact-output"),
    swapPath: hexSchema,
    swapPathHash: hex32Schema,
  }),
  payerIntentTemplate: routerExecutionIntentSchema,
  usdcAuthorizationTemplate: z.object({
    to: hexAddressSchema,
    value: decimalStringSchema,
    validAfter: timestampSchema,
    validBefore: timestampSchema,
    nonce: hex32Schema,
  }),
  requestSignatureTemplate: z.object({
    domain: z.record(z.unknown()),
    types: z.record(z.unknown()),
    message: z.record(z.unknown()),
  }),
});

export const tagResponseSchema = z.object({
  requestId: requestIdSchema,
  operationId: requestIdSchema,
  status: tagResponseStatusSchema,
  txHash: hexSchema.optional(),
  channelId: hexAddressSchema,
  taggingRecordIds: z.array(decimalStringSchema),
  attribution: z.object({
    mode: attributionModeSchema,
  }),
  sponsor: sponsorInfoSchema.extend({
    gasSponsor: hexAddressSchema,
    feeSponsor: hexAddressSchema,
  }),
  quote: z.object({
    protocolFee: decimalStringSchema,
    pluginFees: decimalStringSchema,
    totalWei: decimalStringSchema,
    tagCount: z.number().int().nonnegative(),
    maxTotalFeeWei: decimalStringSchema,
  }),
  payment: z.object({
    mode: fundingModeSchema,
  }),
  tagger: hexAddressSchema,
  blockNumber: z.number().int().nonnegative().optional(),
  finality: finalityInfoSchema.optional(),
  index: indexInfoSchema,
});

export const channelApiErrorSchema = z.object({
  code: channelApiErrorCodeSchema,
  message: z.string(),
  reason: z.record(z.unknown()).optional(),
  requestId: requestIdSchema,
  operationId: requestIdSchema.optional(),
});

export const operationResponseSchema = z.object({
  operationId: requestIdSchema,
  kind: operationKindSchema,
  fundingMode: fundingModeSchema,
  attributionMode: attributionModeSchema,
  channelId: hexAddressSchema,
  requestHash: hex32Schema,
  status: operationStatusSchema,
  finality: finalityInfoSchema.optional(),
  txHash: hexSchema.optional(),
  requestId: requestIdSchema.optional(),
  sponsor: sponsorInfoSchema.optional(),
  quote: z
    .object({
      maxTotalFeeWei: decimalStringSchema,
      quotedTotalFeeWei: decimalStringSchema.optional(),
      maxUsdcIn: decimalStringSchema.optional(),
    })
    .optional(),
  policyRevision: decimalStringSchema,
  error: z
    .object({
      code: channelApiErrorCodeSchema,
      message: z.string(),
    })
    .optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema.optional(),
  index: indexInfoSchema.optional(),
});

export type QuoteSummary = z.infer<typeof quoteSummarySchema>;
export type FinalityInfo = z.infer<typeof finalityInfoSchema>;
export type IndexInfo = z.infer<typeof indexInfoSchema>;
export type SponsorInfo = z.infer<typeof sponsorInfoSchema>;
export type ChannelTestFaucet = z.infer<typeof channelTestFaucetSchema>;
export type ChannelCapabilities = z.infer<typeof channelCapabilitiesSchema>;
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;
export type TxPlanResponse = z.infer<typeof txPlanResponseSchema>;
export type TagResponse = z.infer<typeof tagResponseSchema>;
export type ChannelApiError = z.infer<typeof channelApiErrorSchema>;
export type OperationResponse = z.infer<typeof operationResponseSchema>;
