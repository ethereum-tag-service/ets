<!-- last-reviewed: 2026-04-30 -->
# ETSChannel `applyTags()` With `viem`

`ETSChannel` exposes one deployable `applyTags()` write entrypoint for tagging records:

- unified path: `applyTags(AuthorizedTagRequest, TagExecutionPayload, AuthorizationBundle)`

Use `IMPLICIT_SELF` with an empty authorization bundle when the caller is tagging as itself. Use signed `SELF`, `DELEGATED`, or `ASSERTED` authorization when a submitter, signer, delegation, sponsored execution, or router-funded execution is involved.

Important: both paths spend from the **channel's ETH balance**. You can either pre-fund the channel with `deposit()` or send `value` with a payable write so the channel is funded and consumed in the same transaction.

## Shared Setup

```ts
import {
  createPublicClient,
  createWalletClient,
  custom,
  getContract,
  http,
  parseEther,
  zeroAddress,
} from "viem";
import { baseSepolia } from "viem/chains";
import { ETSChannelABI, IChannelApiPolicyABI } from "@ethereum-tag-service/contracts/abis";
import {
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
  type AuthorizedTagRequest,
  type TagExecutionPayload,
} from "@ethereum-tag-service/channel-api-types";

const channelAddress = "0xYourChannelAddress" as const;

const publicClient = createPublicClient({
  chain: baseSepolia,
  transport: http(),
});

const walletClient = createWalletClient({
  chain: baseSepolia,
  transport: custom(window.ethereum),
});

const [account] = await walletClient.getAddresses();

const channel = getContract({
  address: channelAddress,
  abi: ETSChannelABI,
  client: {
    public: publicClient,
    wallet: walletClient,
  },
});

const rawInput = {
  targetURI: "https://warpcast.com/alice/0x1234",
  tagStrings: ["#farcaster", "#photo"],
  recordType: "cast",
  // Target-data envelope (AUTONOMOUS-TARGET-DATA-SPEC.md §3.1): required on
  // every input. Version 0 + "0x" = no observation; version 1 carries the
  // exact ETS Target Metadata v0 JSON bytes as hex, emitted immutably as a
  // TargetDataObserved event in the same transaction.
  targetDataVersion: 0,
  targetData: "0x",
} as const;
```

## 1. Implicit-Self `applyTags(request, payload, auth)`

This is the simplest channel write after the legacy direct-call cutover:

- caller is the tagger
- request envelope uses `IMPLICIT_SELF`
- no signature
- provenance resolves as `IMPLICIT_SELF`

For a one-off implicit-self write, send the quoted fee along with the call itself:

```ts
const payload: TagExecutionPayload = {
  inputs: [rawInput],
};

const chainId = await publicClient.getChainId();
const deadline = Math.floor(Date.now() / 1000) + 300;
const clientRequestId =
  "0x1111111111111111111111111111111111111111111111111111111111111111" as const;

const policyAddress = await channel.read.channelApiPolicy();
const policyRevision = await publicClient.readContract({
  address: policyAddress,
  abi: IChannelApiPolicyABI,
  functionName: "policyRevision",
  args: [channelAddress],
});

const requestArgs = {
  requestVersion: 1,
  channel: channelAddress,
  action: 0,
  attributionModeClaim: 3,
  tagger: account,
  inputsHash: hashExtendedTagExecutionPayload(payload),
  maxTotalFeeWei: parseEther("0.01"),
  deadline: BigInt(deadline),
  chainId: BigInt(chainId),
  clientRequestId,
  policyRevision,
} as const;

const quote = await channel.read.quoteAuthorizedRequest([requestArgs, payload]);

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

await channel.write.applyTags([requestArgs, payload, emptyAuth], {
  account,
  value: quote.totalFeeWei,
});
```

That works because `applyTags()` is `payable`, and during execution `address(this).balance` already includes the transaction's `msg.value`.

If you want to pre-fund the channel and spend from that balance across multiple writes, you can split it into two calls:

```ts
await channel.write.deposit({
  account,
  value: quote.totalFeeWei,
});

await channel.write.applyTags([requestArgs, payload, emptyAuth], {
  account,
});
```

In other words:

- `value` on `applyTags(request,payload,auth)` = fund and spend in one transaction
- `deposit()` = pre-fund the channel for later writes

## 2. Authorized `applyTags(request, payload, auth)`

This is the standardized Channel API write path. For `SELF`, `DELEGATED`, and `ASSERTED` modes, you build a payload, bind it into an `AuthorizedTagRequest`, sign the request, and call the three-argument overload.

The example below shows a `SELF` write. The same shape also supports `DELEGATED` and `ASSERTED` flows by changing the signer and `auth` bundle.

```ts
const payload: TagExecutionPayload = {
  inputs: [rawInput],
};

const chainId = await publicClient.getChainId();
const deadline = Math.floor(Date.now() / 1000) + 300;
const clientRequestId =
  "0x1111111111111111111111111111111111111111111111111111111111111111" as const;

const policyAddress = await channel.read.channelApiPolicy();
const policyRevision = await publicClient.readContract({
  address: policyAddress,
  abi: IChannelApiPolicyABI,
  functionName: "policyRevision",
  args: [channelAddress],
});

const draftRequestArgs = {
  requestVersion: 1,
  channel: channelAddress,
  action: 0,
  attributionModeClaim: 2,
  tagger: account,
  inputsHash: hashExtendedTagExecutionPayload(payload),
  maxTotalFeeWei: parseEther("0.01"),
  deadline: BigInt(deadline),
  chainId: BigInt(chainId),
  clientRequestId,
  policyRevision,
} as const;

const quote = await channel.read.quoteAuthorizedRequest([draftRequestArgs, payload]);

await channel.write.deposit({
  account,
  value: quote.totalFeeWei,
});

const request: AuthorizedTagRequest = {
  requestVersion: 1,
  channel: channelAddress,
  action: 0,
  attributionModeClaim: 2,
  tagger: account,
  inputsHash: draftRequestArgs.inputsHash,
  maxTotalFeeWei: quote.totalFeeWei.toString(),
  deadline,
  chainId,
  clientRequestId,
  policyRevision: policyRevision.toString(),
};

const requestSignature = await walletClient.signTypedData({
  account,
  ...toAuthorizedTagRequestTypedData(request),
});

const emptyDelegation = {
  version: 0,
  tagger: zeroAddress,
  channel: zeroAddress,
  validUntil: 0n,
  epoch: 0n,
  chainId: 0n,
} as const;

const auth = {
  requestSignature,
  delegation: emptyDelegation,
  delegationSignature: "0x",
} as const;

const requestArgs = {
  ...draftRequestArgs,
  maxTotalFeeWei: quote.totalFeeWei,
} as const;

await channel.write.applyTags([requestArgs, payload, auth], {
  account,
});
```

That three-argument call hits the authorized overload:

```solidity
applyTags(
  AuthorizedTagRequest calldata request,
  TagExecutionPayload calldata payload,
  AuthorizationBundle calldata auth
)
```

## Cutover Note

The legacy one-argument direct overload (`applyTags(TaggingRecordRawInput[])`) and owner relay functions (`applyTagsFor*`) are removed from the final Channel API v1 ABI. `viem` callers should always pass `[request, payload, auth]` to `functionName: "applyTags"` for channel tagging writes.
