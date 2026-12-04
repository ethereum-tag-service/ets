import { hashExtendedTagExecutionPayload } from "@ethereum-tag-service/channel-api-types";
import { encodeFunctionData, zeroAddress } from "viem";

type ChannelWriteMethod = "applyTags" | "replaceTags" | "removeTags";

type RawTagInput = {
  targetURI: string;
  tagStrings: string[];
  recordType: string;
  targetDataVersion?: number;
  targetData?: `0x${string}`;
};

/**
 * Fill the spec §3.1 target-data envelope with the empty ("no observation")
 * default on every input that does not set one, so legacy-shaped test inputs
 * produce valid extended payloads (spec §7).
 */
export function extendInputs(inputs: RawTagInput[]) {
  return inputs.map((input) => ({
    targetDataVersion: 0,
    targetData: "0x" as `0x${string}`,
    ...input,
  }));
}

export function toExtendedPayload(inputs: RawTagInput[]) {
  return { inputs: extendInputs(inputs) };
}

/**
 * Call an ETS Core channel-gated entry point through the registered
 * ChannelCallerMock. The spec §5.4 gate admits only registered, unpaused
 * channel contracts, so direct core tests route through the mock; the mock
 * (not the sending account) is the record's channel identity.
 */
export async function coreAsChannel({
  contracts,
  functionName,
  args,
  account,
  value,
}: {
  contracts: any;
  functionName: string;
  args: readonly unknown[];
  account: { address: `0x${string}` } | any;
  value?: bigint;
}) {
  const data = encodeFunctionData({ abi: contracts.ETS.abi, functionName, args });
  return contracts.ChannelCaller.write.execute([contracts.ETS.address, data], {
    account,
    ...(value !== undefined ? { value } : {}),
  });
}

let clientRequestCounter = 0n;

const emptyDelegation = {
  version: 0,
  tagger: zeroAddress,
  channel: zeroAddress,
  validUntil: 0n,
  epoch: 0n,
  chainId: 0n,
} as const;

const emptyAuth = {
  requestSignature: "0x",
  delegation: emptyDelegation,
  delegationSignature: "0x",
} as const;

function nextClientRequestId() {
  clientRequestCounter += 1n;
  return `0x${clientRequestCounter.toString(16).padStart(64, "0")}` as `0x${string}`;
}

function actionForMethod(method: ChannelWriteMethod) {
  if (method === "replaceTags") return 1;
  if (method === "removeTags") return 2;
  return 0;
}

function toPayload(inputs: RawTagInput[]) {
  return toExtendedPayload(inputs);
}

export async function writeImplicitSelfTags({
  contracts,
  publicClient,
  method,
  inputs,
  account,
  channelContract = contracts.ETSChannel,
  value,
}: {
  contracts: any;
  publicClient: any;
  method: ChannelWriteMethod;
  inputs: RawTagInput[];
  account: { address: `0x${string}` };
  channelContract?: any;
  value?: bigint;
}) {
  const payload = toPayload(inputs);
  const block = await publicClient.getBlock();
  const chainId = await publicClient.getChainId();
  const channelAddress = channelContract.address as `0x${string}`;
  const request = {
    requestVersion: 1,
    channel: channelAddress,
    action: actionForMethod(method),
    attributionModeClaim: 3,
    tagger: account.address,
    inputsHash: hashExtendedTagExecutionPayload(payload),
    maxTotalFeeWei: 2n ** 128n,
    deadline: block.timestamp + 3600n,
    chainId: BigInt(chainId),
    clientRequestId: nextClientRequestId(),
    policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([channelAddress]),
  };
  const quote = await channelContract.read.quoteAuthorizedRequest([request, payload]);

  return channelContract.write[method]([request, payload, emptyAuth], {
    account,
    value: value ?? quote.totalFeeWei,
  });
}
