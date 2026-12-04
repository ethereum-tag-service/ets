import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  ChannelApiPolicyPluginABI,
  ETSAccessControlsABI,
  ETSChannelABI,
  ETSCoreABI,
  ETSTokenABI,
} from "@ethereum-tag-service/contracts/abis";
import { type Address, BaseError, ContractFunctionZeroDataError, type Hex, isAddress, zeroAddress } from "viem";
import {
  APPLY_ACTION,
  type AuthorizedTagRequest,
  type Delegation,
  REMOVE_ACTION,
  REPLACE_ACTION,
  TARGET_DATA_VERSION_METADATA_V0,
  type TagExecutionInput,
  type TagExecutionPayload,
  hashAuthorizedTagRequest,
  hashExtendedTagExecutionPayload,
  normalizeClientRequestId,
  toAuthorizedTagRequestTypedData,
  toDelegationTypedData,
  validateTargetDataBatch,
  validateTargetMetadataV0Bytes,
} from "../../../channel-api-types/dist/index.js";
import type { ReadContext, WriteContext } from "./types.js";

export type ChannelActionMethod = "applyTags" | "replaceTags" | "removeTags";
export type DirectAttributionMode = "implicit-self" | "self" | "delegated";
export type PolicyAttributionMode = "asserted" | "delegated" | "self";
export type FundingModeName = "router" | "sponsored";
export type SelfModifyAction = "append" | "replace" | "remove";

const MAX_UINT256 = (1n << 256n) - 1n;

const actionCodes = {
  applyTags: APPLY_ACTION,
  replaceTags: REPLACE_ACTION,
  removeTags: REMOVE_ACTION,
} as const;

// Must match IETS.AttributionMode enum ordering — packages/contracts/contracts/interfaces/IETS.sol
const directAttributionClaims = {
  "implicit-self": 3,
  delegated: 1,
  self: 2,
} as const;

// Must match IETS.AttributionMode enum ordering — packages/contracts/contracts/interfaces/IETS.sol
const policyAttributionClaims = {
  asserted: 0,
  delegated: 1,
  self: 2,
} as const;

const fundingModeCodes = {
  router: 1,
  sponsored: 2,
} as const;

const selfModifyActionCodes = {
  append: 0,
  replace: 1,
  remove: 2,
} as const;

export const EMPTY_DELEGATION_ARGS = {
  version: 0,
  tagger: zeroAddress,
  channel: zeroAddress,
  validUntil: 0n,
  epoch: 0n,
  chainId: 0n,
} as const;

export const EMPTY_AUTH_ARGS = {
  requestSignature: "0x",
  delegation: EMPTY_DELEGATION_ARGS,
  delegationSignature: "0x",
} as const;

export type ContractDelegationArgs = typeof EMPTY_DELEGATION_ARGS | ReturnType<typeof delegationToContractArgs>;

export interface ContractAuthorizationArgs {
  requestSignature: Hex;
  delegation: ContractDelegationArgs;
  delegationSignature: Hex;
}

export interface AuthorizedQuote {
  protocolFeeWei: bigint;
  pluginFeeWei: bigint;
  totalFeeWei: bigint;
  recordCount: number;
  totalTags: number;
  maxTagsPerRecordSeen: number;
}

export interface PreparedLocalAuthorizedAction {
  channelAddress: Address;
  policyAddress: Address;
  request: AuthorizedTagRequest;
  requestArgs: ReturnType<typeof requestToContractArgs>;
  payload: TagExecutionPayload;
  payloadArgs: ReturnType<typeof payloadToContractArgs>;
  authArgs: ContractAuthorizationArgs;
  quote: AuthorizedQuote;
  requestHash: Hex;
  channelBalanceWei: bigint;
}

export interface PreparedDelegation {
  channelAddress: Address;
  policyAddress: Address;
  delegation: Delegation;
  delegationArgs: ReturnType<typeof delegationToContractArgs>;
  signature: Hex;
  typedData: ReturnType<typeof toDelegationTypedData>;
}

export interface DelegationBearerToken {
  version: 1;
  channelAddress: Address;
  policyAddress: Address;
  signer?: Address;
  delegation: Delegation;
  delegationSignature: Hex;
}

function randomHex32(): Hex {
  return `0x${randomBytes(32).toString("hex")}`;
}

export function buildPayload(input: TagExecutionInput): TagExecutionPayload {
  return { inputs: [input] };
}

/**
 * Validates every input's target-data envelope against the frozen consensus
 * invariants (AUTONOMOUS-TARGET-DATA-SPEC.md §3.2/§9) and, for version-1
 * envelopes, refuses to sign bytes that are not valid ETS Target Metadata v0
 * (ADR-002) — an adapter MAY validate and refuse, and this CLI does (spec
 * §12.1). Never rewrites bytes; it only accepts or rejects.
 */
export function assertSignableTargetData(payload: TagExecutionPayload): void {
  const violations = validateTargetDataBatch(
    payload.inputs.map(({ targetDataVersion, targetData }) => ({ targetDataVersion, targetData })),
  );
  if (violations.length > 0) {
    const summary = violations.map((violation) => JSON.stringify(violation)).join("; ");
    throw new Error(`Target data violates the protocol envelope rules: ${summary}`);
  }

  for (const input of payload.inputs) {
    if (input.targetDataVersion !== TARGET_DATA_VERSION_METADATA_V0) continue;
    const result = validateTargetMetadataV0Bytes(input.targetData);
    if (!result.valid) {
      throw new Error(
        `Target data for ${input.targetURI} is not valid ETS Target Metadata v0: ${result.errors.join("; ")}. Fix the payload, or use a different nonzero targetDataVersion for opaque bytes.`,
      );
    }
  }
}

export interface TargetDataCliOptions {
  targetData?: string;
  targetDataFile?: string;
  targetDataVersion?: string;
}

/**
 * Resolves the CLI target-data flags into the wire envelope. Bytes are taken
 * exactly as supplied — a `0x` value is used verbatim, any other inline value
 * is UTF-8 encoded as-is, and a file is read raw — because the protocol signs
 * and hashes the exact bytes with no canonicalization (spec §4.2). The
 * version defaults to 1 (ETS Target Metadata v0) when data is present and 0
 * (no observation) when it is absent.
 */
export function resolveTargetDataEnvelope(options: TargetDataCliOptions): {
  targetDataVersion: number;
  targetData: Hex;
} {
  if (options.targetData !== undefined && options.targetDataFile !== undefined) {
    throw new Error("Use either --target-data or --target-data-file, not both");
  }

  let targetData: Hex = "0x";
  if (options.targetDataFile !== undefined) {
    targetData = `0x${readFileSync(options.targetDataFile).toString("hex")}` as Hex;
  } else if (options.targetData !== undefined) {
    if (options.targetData.startsWith("0x") || options.targetData.startsWith("0X")) {
      // A 0x-prefixed value is always meant as raw bytes: reject malformed
      // hex here with a usable message instead of letting it surface later
      // as a raw schema error (bytes come in even-length hex pairs).
      if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(options.targetData)) {
        throw new Error(
          `Invalid --target-data "${options.targetData}": a 0x-prefixed value must be even-length hexadecimal bytes (e.g. "0x7b7d").`,
        );
      }
      targetData = options.targetData as Hex;
    } else {
      targetData = `0x${Buffer.from(options.targetData, "utf8").toString("hex")}` as Hex;
    }
  }

  const hasData = targetData !== "0x";
  const targetDataVersion =
    options.targetDataVersion !== undefined
      ? Number.parseInt(options.targetDataVersion, 10)
      : hasData
        ? TARGET_DATA_VERSION_METADATA_V0
        : 0;
  if (!Number.isInteger(targetDataVersion) || targetDataVersion < 0 || targetDataVersion > 65535) {
    throw new Error(`Invalid --target-data-version "${options.targetDataVersion}". Expected an integer 0-65535.`);
  }

  return { targetDataVersion, targetData };
}

export function buildClientRequestId(seed?: string): Hex {
  if (!seed) return randomHex32();
  return normalizeClientRequestId(seed);
}

export function normalizeForJson<T>(value: T): T {
  if (typeof value === "bigint") return value.toString() as T;
  if (Array.isArray(value)) return value.map((entry) => normalizeForJson(entry)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeForJson(entry)])) as T;
  }

  return value;
}

export function parseDirectAttributionMode(mode: string): DirectAttributionMode {
  if (mode === "implicit-self" || mode === "self" || mode === "delegated") return mode;
  throw new Error(`Unsupported attribution mode "${mode}". Expected "implicit-self", "self", or "delegated".`);
}

export function parsePolicyAttributionMode(mode: string): PolicyAttributionMode {
  if (mode === "asserted" || mode === "delegated" || mode === "self") return mode;
  throw new Error(`Unsupported attribution mode "${mode}". Expected "asserted", "delegated", or "self".`);
}

export function parseFundingMode(mode: string): FundingModeName {
  if (mode === "router" || mode === "sponsored") return mode;
  throw new Error(`Unsupported funding mode "${mode}". Expected "router" or "sponsored".`);
}

export function parseBooleanArgument(value: string): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`Unsupported boolean value "${value}". Expected "true" or "false".`);
}

export function parseUnixTimestamp(value: string, fieldName: string): bigint {
  try {
    const parsed = BigInt(value);
    if (parsed <= 0n) throw new Error("must be positive");
    return parsed;
  } catch (error) {
    throw new Error(`Invalid ${fieldName}: ${String(error)}`);
  }
}

export function parseOptionalBigInt(value: string | undefined, fieldName: string): bigint | null {
  if (!value) return null;
  try {
    return BigInt(value);
  } catch (error) {
    throw new Error(`Invalid ${fieldName}: ${String(error)}`);
  }
}

/** ETSChannel.MAX_CHANNEL_URL_BYTES. */
export const MAX_CHANNEL_URL_BYTES = 200;
/** ETSChannel.MAX_CHANNEL_DESCRIPTION_BYTES. */
export const MAX_CHANNEL_DESCRIPTION_BYTES = 160;

/**
 * Checks a channel URL and description against the contract's limits, which
 * count UTF-8 bytes, not characters. Empty strings are valid and clear the value.
 */
export function assertChannelProfileWithinLimits(url: string, description: string): void {
  const encoder = new TextEncoder();
  const urlBytes = encoder.encode(url).length;
  if (urlBytes > MAX_CHANNEL_URL_BYTES) {
    throw new Error(`Channel URL is ${urlBytes} bytes. The maximum is ${MAX_CHANNEL_URL_BYTES} bytes.`);
  }
  const descriptionBytes = encoder.encode(description).length;
  if (descriptionBytes > MAX_CHANNEL_DESCRIPTION_BYTES) {
    throw new Error(
      `Channel description is ${descriptionBytes} bytes. The maximum is ${MAX_CHANNEL_DESCRIPTION_BYTES} bytes.`,
    );
  }
}

export interface ChannelProfile {
  url: string;
  description: string;
}

/** The channel's RPC endpoint could not answer a profile read. */
export class ChannelProfileReadError extends Error {
  constructor(channelAddress: Address, cause: unknown) {
    const detail =
      cause instanceof BaseError ? cause.shortMessage : cause instanceof Error ? cause.message : String(cause);
    super(`Could not read the profile of channel ${channelAddress}: ${detail}`, { cause });
    this.name = "ChannelProfileReadError";
  }
}

/**
 * True when a contract read failed because the contract has no such function:
 * the call succeeded and returned no data. That is what ETSChannel before
 * v0.1.0 does for an unknown selector: its payable fallback accepts the call
 * and returns nothing; it never reverts.
 *
 * False for everything else, a revert included. viem reports a JSON-RPC
 * `-32603 Internal error` reply as ContractFunctionRevertedError, so a revert
 * can be a provider failure and is not evidence about the contract.
 */
export function isMissingContractFunction(error: unknown): boolean {
  if (!(error instanceof BaseError)) return false;
  return error.walk((cause) => cause instanceof ContractFunctionZeroDataError) !== null;
}

/**
 * Reads a channel's URL and description from the contract.
 *
 * Returns null when the channel's logic has no profile getters (ETSChannel
 * before v0.1.0). Throws ChannelProfileReadError when the read failed for any
 * other reason, so a transport failure is not reported as an old channel.
 */
export async function readChannelProfile(
  ctx: Pick<ReadContext, "publicClient">,
  channelAddress: Address,
): Promise<ChannelProfile | null> {
  try {
    const url = (await ctx.publicClient.readContract({
      address: channelAddress,
      abi: ETSChannelABI,
      functionName: "getChannelUrl",
    })) as string;
    const description = (await ctx.publicClient.readContract({
      address: channelAddress,
      abi: ETSChannelABI,
      functionName: "getChannelDescription",
    })) as string;
    return { url, description };
  } catch (error) {
    if (isMissingContractFunction(error)) return null;
    throw new ChannelProfileReadError(channelAddress, error);
  }
}

/**
 * Stops before a profile transaction is sent to a channel that cannot store
 * one. On ETSChannel before v0.1.0 `setChannelProfile` lands in the payable
 * fallback: the transaction succeeds, costs gas and stores nothing.
 */
export async function assertChannelSupportsProfile(
  ctx: Pick<ReadContext, "publicClient">,
  channelAddress: Address,
  channelName: string,
): Promise<void> {
  const profile = await readChannelProfile(ctx, channelAddress);
  if (profile === null) {
    throw new Error(
      `Channel "${channelName}" does not support a channel profile: its logic predates ETSChannel v0.1.0. No transaction was sent.`,
    );
  }
}

export async function resolveChannelAddress(ctx: ReadContext, channelName: string): Promise<Address> {
  const channelAddress = (await ctx.publicClient.readContract({
    address: ctx.contracts.accessControls,
    abi: ETSAccessControlsABI,
    functionName: "getChannelAddressFromName",
    args: [channelName],
  })) as Address;

  if (channelAddress === zeroAddress) {
    throw new Error(`Channel "${channelName}" not found`);
  }

  return channelAddress;
}

export async function resolveChannelPolicyAddress(ctx: ReadContext, channelAddress: Address): Promise<Address> {
  const policyAddress = (await ctx.publicClient.readContract({
    address: channelAddress,
    abi: ETSChannelABI,
    functionName: "channelApiPolicy",
  })) as Address;

  if (policyAddress === zeroAddress) {
    throw new Error(`Channel ${channelAddress} does not have ChannelApiPolicyPlugin configured`);
  }

  return policyAddress;
}

export async function readPolicyRevision(
  ctx: ReadContext,
  channelAddress: Address,
  policyAddress?: Address,
): Promise<bigint> {
  const resolvedPolicy = policyAddress ?? (await resolveChannelPolicyAddress(ctx, channelAddress));

  return (await ctx.publicClient.readContract({
    address: resolvedPolicy,
    abi: ChannelApiPolicyPluginABI,
    functionName: "policyRevision",
    args: [channelAddress],
  })) as bigint;
}

export function buildAuthorizedTagRequest({
  channelAddress,
  action,
  attributionModeClaim,
  tagger,
  payload,
  maxTotalFeeWei,
  deadline,
  chainId,
  clientRequestId,
  policyRevision,
}: {
  channelAddress: Address;
  action: ChannelActionMethod;
  attributionModeClaim: 0 | 1 | 2 | 3;
  tagger: Address;
  payload: TagExecutionPayload;
  maxTotalFeeWei: bigint;
  deadline: bigint;
  chainId: number;
  clientRequestId?: string;
  policyRevision: bigint;
}): AuthorizedTagRequest {
  return {
    requestVersion: 1,
    channel: channelAddress,
    action: actionCodes[action],
    attributionModeClaim,
    tagger,
    inputsHash: hashExtendedTagExecutionPayload(payload),
    maxTotalFeeWei: maxTotalFeeWei.toString(),
    deadline: Number(deadline),
    chainId,
    clientRequestId: buildClientRequestId(clientRequestId),
    policyRevision: policyRevision.toString(),
  };
}

export function requestToContractArgs(request: AuthorizedTagRequest) {
  return {
    requestVersion: request.requestVersion,
    channel: request.channel,
    action: request.action,
    attributionModeClaim: request.attributionModeClaim,
    tagger: request.tagger,
    inputsHash: request.inputsHash,
    maxTotalFeeWei: BigInt(request.maxTotalFeeWei),
    deadline: BigInt(request.deadline),
    chainId: BigInt(request.chainId),
    clientRequestId: normalizeClientRequestId(request.clientRequestId),
    policyRevision: BigInt(request.policyRevision),
  };
}

export function payloadToContractArgs(payload: TagExecutionPayload) {
  return {
    inputs: payload.inputs.map((input) => ({
      targetURI: input.targetURI,
      tagStrings: input.tagStrings,
      recordType: input.recordType,
      targetDataVersion: input.targetDataVersion,
      targetData: input.targetData,
    })),
  };
}

export function delegationToContractArgs(delegation: Delegation) {
  return {
    version: delegation.version,
    tagger: delegation.tagger,
    channel: delegation.channel,
    validUntil: BigInt(delegation.validUntil),
    epoch: BigInt(delegation.epoch),
    chainId: BigInt(delegation.chainId),
  };
}

function requireAddress(value: unknown, fieldName: string): Address {
  if (typeof value !== "string" || !isAddress(value)) {
    throw new Error(`${fieldName} must be an address`);
  }
  return value;
}

function requireHex(value: unknown, fieldName: string): Hex {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]*$/.test(value)) {
    throw new Error(`${fieldName} must be hex`);
  }
  return value as Hex;
}

function normalizeDelegation(value: unknown): Delegation {
  if (!value || typeof value !== "object") throw new Error("missing delegation");
  const input = value as Record<string, unknown>;
  if (Number(input.version) !== 1) throw new Error("delegation.version must be 1");
  return {
    version: 1,
    tagger: requireAddress(input.tagger, "delegation.tagger"),
    channel: requireAddress(input.channel, "delegation.channel"),
    validUntil: Number(input.validUntil),
    epoch: String(input.epoch),
    chainId: Number(input.chainId),
  };
}

export function encodeDelegationToken(prepared: PreparedDelegation, signer?: Address): string {
  const token: DelegationBearerToken = {
    version: 1,
    channelAddress: prepared.channelAddress,
    policyAddress: prepared.policyAddress,
    ...(signer ? { signer } : {}),
    delegation: prepared.delegation,
    delegationSignature: prepared.signature,
  };

  return Buffer.from(JSON.stringify(token), "utf8").toString("base64url");
}

export function decodeDelegationToken(token: string): DelegationBearerToken {
  try {
    const parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as Record<string, unknown>;
    if (Number(parsed.version) !== 1) throw new Error("unsupported version");
    const signer = parsed.signer === undefined ? undefined : requireAddress(parsed.signer, "signer");
    return {
      version: 1,
      channelAddress: requireAddress(parsed.channelAddress, "channelAddress"),
      policyAddress: requireAddress(parsed.policyAddress, "policyAddress"),
      ...(signer ? { signer } : {}),
      delegation: normalizeDelegation(parsed.delegation),
      delegationSignature: requireHex(parsed.delegationSignature, "delegationSignature"),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid delegation token: ${message}`);
  }
}

export async function quoteAuthorizedRequest(
  ctx: ReadContext,
  channelAddress: Address,
  request: AuthorizedTagRequest,
  payload: TagExecutionPayload,
): Promise<AuthorizedQuote> {
  return (await ctx.publicClient.readContract({
    address: channelAddress,
    abi: ETSChannelABI,
    functionName: "quoteAuthorizedRequest",
    args: [requestToContractArgs(request), payloadToContractArgs(payload)],
  })) as AuthorizedQuote;
}

export async function buildLocalAuthorizationBundle(
  ctx: WriteContext,
  request: AuthorizedTagRequest,
  attributionMode: DirectAttributionMode,
  delegationToken?: DelegationBearerToken,
): Promise<ContractAuthorizationArgs> {
  if (attributionMode === "implicit-self") {
    return EMPTY_AUTH_ARGS;
  }

  if (attributionMode === "delegated" && !delegationToken) {
    throw new Error("Delegated attribution requires --delegation-token");
  }

  if (delegationToken?.signer && delegationToken.signer.toLowerCase() !== ctx.account.toLowerCase()) {
    throw new Error(`Delegation token is for signer ${delegationToken.signer}, but current wallet is ${ctx.account}`);
  }

  const requestSignature = await ctx.walletClient.signTypedData({
    account: ctx.walletClient.account,
    ...toAuthorizedTagRequestTypedData(request),
  });

  if (attributionMode === "delegated" && delegationToken) {
    return {
      requestSignature,
      delegation: delegationToContractArgs(delegationToken.delegation),
      delegationSignature: delegationToken.delegationSignature,
    };
  }

  return {
    requestSignature,
    delegation: EMPTY_DELEGATION_ARGS,
    delegationSignature: "0x" as Hex,
  };
}

export async function prepareLocalAuthorizedAction({
  ctx,
  channelName,
  action,
  targetURI,
  tagStrings,
  recordType,
  targetDataVersion,
  targetData,
  attributionMode,
  deadline,
  maxTotalFeeWei,
  clientRequestId,
  delegationToken,
}: {
  ctx: WriteContext;
  channelName: string;
  action: ChannelActionMethod;
  targetURI: string;
  tagStrings: string[];
  recordType: string;
  /** Target-data envelope version; 0 with empty `targetData` means "no observation". */
  targetDataVersion: number;
  /** Exact envelope bytes as a 0x-prefixed hex string; `"0x"` for empty. */
  targetData: Hex;
  attributionMode: DirectAttributionMode;
  deadline: bigint;
  maxTotalFeeWei: bigint | null;
  clientRequestId?: string;
  delegationToken?: DelegationBearerToken;
}): Promise<PreparedLocalAuthorizedAction> {
  const channelAddress = await resolveChannelAddress(ctx, channelName);
  const policyAddress = await resolveChannelPolicyAddress(ctx, channelAddress);
  const policyRevision = await readPolicyRevision(ctx, channelAddress, policyAddress);
  if (attributionMode === "delegated") {
    if (!delegationToken) throw new Error("Delegated attribution requires --delegation-token");
    if (delegationToken.channelAddress.toLowerCase() !== channelAddress.toLowerCase()) {
      throw new Error(`Delegation token is for channel ${delegationToken.channelAddress}, not ${channelAddress}`);
    }
    if (delegationToken.policyAddress.toLowerCase() !== policyAddress.toLowerCase()) {
      throw new Error(`Delegation token is for policy ${delegationToken.policyAddress}, not ${policyAddress}`);
    }
    if (delegationToken.delegation.channel.toLowerCase() !== channelAddress.toLowerCase()) {
      throw new Error(`Delegation token delegation is for channel ${delegationToken.delegation.channel}`);
    }
    if (Number(delegationToken.delegation.chainId) !== ctx.chainId) {
      throw new Error(`Delegation token is for chain ${delegationToken.delegation.chainId}, not ${ctx.chainId}`);
    }
  } else if (delegationToken) {
    throw new Error("--delegation-token can only be used with --attribution delegated");
  }

  const payload = buildPayload({ targetURI, tagStrings, recordType, targetDataVersion, targetData });
  // Target data is bound before signing: refuse to sign envelopes the
  // contract would revert on, and refuse invalid v0 bytes outright.
  assertSignableTargetData(payload);
  const requestTagger = delegationToken?.delegation.tagger ?? ctx.account;
  const initialRequest = buildAuthorizedTagRequest({
    channelAddress,
    action,
    attributionModeClaim: directAttributionClaims[attributionMode],
    tagger: requestTagger,
    payload,
    maxTotalFeeWei: maxTotalFeeWei ?? MAX_UINT256,
    deadline,
    chainId: ctx.chainId,
    clientRequestId,
    policyRevision,
  });
  const quote = await quoteAuthorizedRequest(ctx, channelAddress, initialRequest, payload);
  const feeCeiling = maxTotalFeeWei ?? quote.totalFeeWei;

  if (quote.totalFeeWei > feeCeiling) {
    throw new Error(
      `Quoted total fee ${quote.totalFeeWei.toString()} wei exceeds maxTotalFeeWei ${feeCeiling.toString()} wei`,
    );
  }

  const request = buildAuthorizedTagRequest({
    channelAddress,
    action,
    attributionModeClaim: directAttributionClaims[attributionMode],
    tagger: requestTagger,
    payload,
    maxTotalFeeWei: feeCeiling,
    deadline,
    chainId: ctx.chainId,
    clientRequestId: initialRequest.clientRequestId,
    policyRevision,
  });
  const authArgs = await buildLocalAuthorizationBundle(ctx, request, attributionMode, delegationToken);

  return {
    channelAddress,
    policyAddress,
    request,
    requestArgs: requestToContractArgs(request),
    payload,
    payloadArgs: payloadToContractArgs(payload),
    authArgs,
    quote,
    requestHash: hashAuthorizedTagRequest(request),
    channelBalanceWei: await ctx.publicClient.getBalance({ address: channelAddress }),
  };
}

export async function buildDelegation({
  ctx,
  channelName,
  validUntil,
  tagger,
}: {
  ctx: WriteContext;
  channelName: string;
  validUntil: bigint;
  tagger?: Address;
}): Promise<PreparedDelegation> {
  const channelAddress = await resolveChannelAddress(ctx, channelName);
  const policyAddress = await resolveChannelPolicyAddress(ctx, channelAddress);
  const effectiveTagger = tagger ?? ctx.account;

  if (effectiveTagger.toLowerCase() !== ctx.account.toLowerCase()) {
    throw new Error("Delegation signatures must be produced by the tagger wallet in PRIVATE_KEY");
  }

  const epoch = (await ctx.publicClient.readContract({
    address: policyAddress,
    abi: ChannelApiPolicyPluginABI,
    functionName: "taggerEpoch",
    args: [effectiveTagger],
  })) as bigint;

  const delegation: Delegation = {
    version: 1,
    tagger: effectiveTagger,
    channel: channelAddress,
    validUntil: Number(validUntil),
    epoch: epoch.toString(),
    chainId: ctx.chainId,
  };
  const typedData = toDelegationTypedData(policyAddress, delegation);
  const signature = await ctx.walletClient.signTypedData({
    account: ctx.walletClient.account,
    ...typedData,
  });

  return {
    channelAddress,
    policyAddress,
    delegation,
    delegationArgs: delegationToContractArgs(delegation),
    signature,
    typedData,
  };
}

export async function resolveTagIds(ctx: ReadContext, tagStrings: string[]): Promise<bigint[]> {
  const tagIds: bigint[] = [];

  for (const tag of tagStrings) {
    const exists = (await ctx.publicClient.readContract({
      address: ctx.contracts.token,
      abi: ETSTokenABI,
      functionName: "tagExistsByString",
      args: [tag],
    })) as boolean;

    if (!exists) {
      throw new Error(
        `Tag "${tag}" does not exist. Create it first or use a channel write that can create missing tags.`,
      );
    }

    tagIds.push(
      (await ctx.publicClient.readContract({
        address: ctx.contracts.token,
        abi: ETSTokenABI,
        functionName: "getTagIdByString",
        args: [tag],
      })) as bigint,
    );
  }

  return tagIds;
}

export async function computeTaggingRecordId(
  ctx: ReadContext,
  input: TagExecutionInput,
  channelAddress: Address,
  tagger: Address,
): Promise<bigint> {
  return (await ctx.publicClient.readContract({
    address: ctx.contracts.core,
    abi: ETSCoreABI,
    functionName: "computeTaggingRecordIdFromRawInput",
    args: [input, channelAddress, tagger],
  })) as bigint;
}

export function policyAttributionModeCode(mode: PolicyAttributionMode): number {
  return policyAttributionClaims[mode];
}

export function fundingModeCode(mode: FundingModeName): number {
  return fundingModeCodes[mode];
}

export function selfModifyActionCode(action: SelfModifyAction): number {
  return selfModifyActionCodes[action];
}
