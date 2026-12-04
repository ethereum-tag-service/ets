import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AuthorizedTagRequest as ChannelApiAuthorizedTagRequest,
  type Delegation as ChannelApiDelegation,
  type ExtendedTagExecutionPayload,
  genericWebTargetMetadataBytes,
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
  toDelegationTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { decodeErrorResult, parseEventLogs, toFunctionSelector, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { extendInputs } from "./helpers/channelApi.js";

describe("ETSChannel unified authorized path", async () => {
  const { accounts, contracts, taggingFee, targetDataFee, publicClient, viem } = await loadETSCoreFixture();
  const channel = contracts.ETSChannel.address;
  const secondChannel = contracts.secondChannel.address;
  const channelOwner = accounts.ETSPlatform.account;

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

  async function assignPolicy(channelContract: any, policy: any) {
    await channelContract.write.setChannelApiPolicy([policy.address], { account: channelOwner });
    assert.equal((await channelContract.read.channelApiPolicy()).toLowerCase(), policy.address.toLowerCase());
    return policy;
  }

  async function installPolicy(channelContract: any = contracts.ETSChannel) {
    const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
    return assignPolicy(channelContract, policy);
  }

  async function currentPolicyRevision(policy: any, channelAddress: `0x${string}` = channel) {
    return await policy.read.policyRevision([channelAddress]);
  }

  async function nextDeadline() {
    return Number((await publicClient.getBlock()).timestamp + 3600n);
  }

  async function prepareRequest({
    action,
    attributionModeClaim,
    tagger,
    payload,
    maxTotalFeeWei,
    policyRevision,
    clientRequestId,
    deadline,
    channelAddress = channel,
  }: {
    action: number;
    attributionModeClaim: number;
    tagger: `0x${string}`;
    payload: ExtendedTagExecutionPayload;
    maxTotalFeeWei: bigint;
    policyRevision: bigint;
    clientRequestId: `0x${string}`;
    deadline: number;
    channelAddress?: `0x${string}`;
  }) {
    const chainId = await publicClient.getChainId();
    const request: ChannelApiAuthorizedTagRequest = {
      requestVersion: 1,
      channel: channelAddress,
      action,
      attributionModeClaim,
      tagger,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: maxTotalFeeWei.toString(),
      deadline,
      chainId,
      clientRequestId,
      policyRevision: policyRevision.toString(),
    };

    return {
      typed: request,
      args: {
        requestVersion: 1,
        channel: channelAddress,
        action,
        attributionModeClaim,
        tagger,
        inputsHash: request.inputsHash,
        maxTotalFeeWei,
        deadline: BigInt(deadline),
        chainId: BigInt(chainId),
        clientRequestId,
        policyRevision,
      },
    };
  }

  async function prepareDelegation({
    tagger,
    validUntil,
    epoch,
    channelAddress = channel,
  }: {
    tagger: `0x${string}`;
    validUntil: number;
    epoch: bigint;
    channelAddress?: `0x${string}`;
  }) {
    const chainId = await publicClient.getChainId();
    const delegation: ChannelApiDelegation = {
      version: 1,
      tagger,
      channel: channelAddress,
      validUntil,
      epoch: epoch.toString(),
      chainId,
    };

    return {
      typed: delegation,
      args: {
        version: 1,
        tagger,
        channel: channelAddress,
        validUntil: BigInt(validUntil),
        epoch,
        chainId: BigInt(chainId),
      },
    };
  }

  async function signRequest(signer: any, request: ChannelApiAuthorizedTagRequest) {
    return signer.signTypedData({
      account: signer.account,
      ...toAuthorizedTagRequestTypedData(request),
    });
  }

  async function signDelegation(signer: any, policyAddress: `0x${string}`, delegation: ChannelApiDelegation) {
    return signer.signTypedData({
      account: signer.account,
      ...toDelegationTypedData(policyAddress, delegation),
    });
  }

  async function getRecordId(
    payloadInput: { targetURI: string; tagStrings: string[]; recordType: string },
    tagger: `0x${string}`,
    channelAddress: `0x${string}` = channel,
  ) {
    const targetId = await contracts.ETSTarget.read.computeTargetId([payloadInput.targetURI]);
    return contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
      targetId,
      payloadInput.recordType,
      channelAddress,
      tagger,
    ]);
  }

  function normalizeValue(value: unknown): unknown {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "string" && value.startsWith("0x")) return value.toLowerCase();
    if (Array.isArray(value)) return value.map((entry) => normalizeValue(entry));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeValue(entry)]));
    }
    return value;
  }

  function expectEvent(logs: any[], eventName: string) {
    const matchingLogs = logs.filter((log) => log.eventName === eventName);
    assert.equal(matchingLogs.length, 1, `${eventName} should be emitted exactly once`);
    return matchingLogs[0];
  }

  function logAuthorizedDiagnostics(
    label: string,
    receipt: any,
    quote: any,
    authorizedEvent: any,
    channelBalanceDelta: bigint,
    extra: Record<string, unknown> = {},
  ) {
    console.log(
      "[authorized-diagnostics]",
      JSON.stringify({
        label,
        gasUsed: receipt.gasUsed.toString(),
        blockNumber: receipt.blockNumber.toString(),
        quote: normalizeValue(quote),
        channelBalanceDeltaWei: channelBalanceDelta.toString(),
        resolved: normalizeValue(authorizedEvent.args ?? {}),
        extra: normalizeValue(extra),
      }),
    );
  }

  async function depositQuote(channelContract: any, totalFeeWei: bigint) {
    if (totalFeeWei === 0n) return;
    await channelContract.write.deposit({
      account: channelOwner,
      value: totalFeeWei,
    });
  }

  async function authorizationForMode({
    policy,
    prepared,
    resolvedMode,
    requestSigner = accounts.User3,
    submitter = accounts.User4,
    taggerSigner = accounts.User2,
  }: {
    policy: any;
    prepared: Awaited<ReturnType<typeof prepareRequest>>;
    resolvedMode: "ASSERTED" | "DELEGATED" | "SELF" | "IMPLICIT_SELF";
    requestSigner?: any;
    submitter?: any;
    taggerSigner?: any;
  }) {
    if (resolvedMode === "IMPLICIT_SELF") {
      return {
        auth: emptyAuth,
        submitter: taggerSigner,
      };
    }

    if (resolvedMode === "SELF") {
      return {
        auth: {
          requestSignature: await signRequest(taggerSigner, prepared.typed),
          delegation: emptyDelegation,
          delegationSignature: "0x",
        },
        submitter,
      };
    }

    if (resolvedMode === "ASSERTED") {
      return {
        auth: {
          requestSignature: await signRequest(requestSigner, prepared.typed),
          delegation: emptyDelegation,
          delegationSignature: "0x",
        },
        submitter,
      };
    }

    const delegation = await prepareDelegation({
      tagger: taggerSigner.account.address,
      validUntil: await nextDeadline(),
      epoch: await policy.read.taggerEpoch([taggerSigner.account.address]),
      channelAddress: prepared.args.channel,
    });

    return {
      auth: {
        requestSignature: await signRequest(requestSigner, prepared.typed),
        delegation: delegation.args,
        delegationSignature: await signDelegation(taggerSigner, policy.address, delegation.typed),
      },
      submitter,
    };
  }

  async function executeAuthorized({
    label,
    method,
    channelContract = contracts.ETSChannel,
    policy,
    requestArgs,
    payload,
    auth,
    sender,
  }: {
    label: string;
    method: "applyTags" | "replaceTags" | "removeTags";
    channelContract?: any;
    policy: any;
    requestArgs: any;
    payload: ExtendedTagExecutionPayload;
    auth: any;
    sender: any;
  }) {
    const quote = await channelContract.read.quoteAuthorizedRequest([requestArgs, payload]);
    await depositQuote(channelContract, quote.totalFeeWei);
    const channelBalanceBefore = await publicClient.getBalance({ address: channelContract.address });
    const txHash = await channelContract.write[method]([requestArgs, payload, auth], {
      account: sender.account,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const channelBalanceAfter = await publicClient.getBalance({ address: channelContract.address });
    const channelBalanceDelta = channelBalanceBefore - channelBalanceAfter;
    const policyLogs = parseEventLogs({ abi: policy.abi, logs: receipt.logs });
    const etsLogs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });
    const authorizedEvent = expectEvent(policyLogs, "RequestAuthorized");

    assert.equal(channelBalanceDelta, quote.totalFeeWei);
    logAuthorizedDiagnostics(label, receipt, quote, authorizedEvent, channelBalanceDelta);

    return {
      quote,
      receipt,
      policyLogs,
      etsLogs,
      authorizedEvent,
      channelBalanceDelta,
    };
  }

  async function expectAuthorizedRevert({
    label,
    method,
    channelContract = contracts.ETSChannel,
    requestArgs,
    payload,
    auth,
    sender,
    errorFragment,
  }: {
    label: string;
    method: "applyTags" | "replaceTags" | "removeTags";
    channelContract?: any;
    requestArgs: any;
    payload: ExtendedTagExecutionPayload;
    auth: any;
    sender: any;
    errorFragment: string;
  }) {
    try {
      await channelContract.write[method]([requestArgs, payload, auth], {
        account: sender.account,
      });
      assert.fail(`${label} should have reverted with ${errorFragment}`);
    } catch (error: any) {
      const raw = error?.walk?.((entry: any) => entry && typeof entry === "object" && "data" in entry);
      const revertData =
        typeof raw?.data === "string" ? raw.data : typeof raw?.data?.data === "string" ? raw.data.data : undefined;

      let decodedErrorName: string | undefined;
      if (revertData) {
        try {
          decodedErrorName = decodeErrorResult({
            abi: [...channelContract.abi, ...contracts.ChannelApiPolicyPlugin.abi, ...contracts.ETS.abi],
            data: revertData as `0x${string}`,
          }).errorName;
        } catch {}
      }

      assert.ok(
        error.message.includes(errorFragment) || decodedErrorName === errorFragment,
        `${label} should include ${errorFragment}, received ${decodedErrorName ?? error.message}`,
      );
    }
  }

  it("accepts deposits and emits ChannelFunded", async () => {
    const txHash = await contracts.ETSChannel.write.deposit({
      account: accounts.User1.account,
      value: taggingFee,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const logs = parseEventLogs({ abi: contracts.ETSChannel.abi, logs: receipt.logs });
    const fundedEvent = logs.find((log) => log.eventName === "ChannelFunded");

    assert.ok(fundedEvent, "ChannelFunded should be emitted");
    assert.equal((fundedEvent?.args as any).funder.toLowerCase(), accounts.User1.account.address.toLowerCase());
    assert.equal((fundedEvent?.args as any).amount, taggingFee);
  });

  it("exposes only the unified ETSChannel tagging write ABI", async () => {
    function abiType(input: any): string {
      if (input.type.startsWith("tuple")) {
        const suffix = input.type.slice("tuple".length);
        return `(${input.components.map((component: any) => abiType(component)).join(",")})${suffix}`;
      }
      return input.type;
    }

    function abiSelector(entry: any) {
      return toFunctionSelector(`${entry.name}(${entry.inputs.map((input: any) => abiType(input)).join(",")})`);
    }

    const channelFunctions = contracts.ETSChannel.abi.filter((entry: any) => entry.type === "function");
    const channelSelectors = new Set(channelFunctions.map((entry: any) => abiSelector(entry)));
    const legacySelectors = [
      "applyTags((string,string[],string)[])",
      "replaceTags((string,string[],string)[])",
      "removeTags((string,string[],string)[])",
      "applyTagsFor((string,string[],string)[],address)",
      "applyTagsForMany((string,string[],string)[],address[])",
      "applyTagsForManyBestEffort((string,string[],string)[],address[],bytes32[])",
    ];

    for (const signature of legacySelectors) {
      assert.equal(channelSelectors.has(toFunctionSelector(signature)), false, `${signature} selector must be absent`);
    }

    for (const action of ["applyTags", "replaceTags", "removeTags"]) {
      assert.equal(
        channelFunctions.some((entry: any) => entry.name === action && entry.inputs.length === 3),
        true,
        `${action}(request,payload,auth) must remain exported`,
      );
      assert.equal(
        channelFunctions.some((entry: any) => entry.name === action && entry.inputs.length === 1),
        false,
        `${action}(rawInput[]) must be absent`,
      );
    }

    const etsSelectors = new Set(
      contracts.ETS.abi.filter((entry: any) => entry.type === "function").map((entry: any) => abiSelector(entry)),
    );
    assert.equal(
      etsSelectors.has(toFunctionSelector("taggerModifyTags(uint256,uint256[],uint8)")),
      true,
      "ETS.taggerModifyTags sovereignty primitive must remain exported",
    );
  });

  it("quotes and executes implicit-self requests through hooks while storing IMPLICIT_SELF provenance", async () => {
    const policy = await installPolicy();
    await policy.write.setRequestSizeLimits([channel, 2, 5, 5], { account: channelOwner });

    const beforePlugin = await viem.deployContract("MockBeforeActionPlugin", [false]);
    const afterPlugin = await viem.deployContract("MockAfterActionPlugin", [false]);
    await contracts.ETSChannel.write.installPlugin([beforePlugin.address, 2], { account: channelOwner });
    await contracts.ETSChannel.write.installPlugin([afterPlugin.address, 3], { account: channelOwner });
    await contracts.ETSChannel.write.setPluginsEnabled([true], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/implicit-self",
          tagStrings: ["#UnifiedImplicitAlpha"],
          recordType: "bookmark",
        },
        {
          targetURI: "https://ets.xyz/unified/implicit-self",
          tagStrings: ["#UnifiedImplicitAlpha", "#UnifiedImplicitBeta"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 3,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee * 3n,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000001001",
      deadline: await nextDeadline(),
    });

    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]);
    assert.equal(quote.protocolFeeWei, taggingFee * 2n);
    assert.equal(quote.pluginFeeWei, 0n);
    assert.equal(quote.totalFeeWei, taggingFee * 2n);
    assert.equal(quote.recordCount, 2);
    assert.equal(quote.totalTags, 3);
    assert.equal(quote.maxTagsPerRecordSeen, 2);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: quote.totalFeeWei,
    });

    const txHash = await contracts.ETSChannel.write.applyTags([prepared.args, payload, emptyAuth], {
      account: accounts.User2.account,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });

    const policyLogs = parseEventLogs({ abi: policy.abi, logs: receipt.logs });
    const authorizedEvent = policyLogs.find((log) => log.eventName === "RequestAuthorized");
    assert.ok(authorizedEvent, "RequestAuthorized should be emitted");
    assert.equal(Number((authorizedEvent?.args as any).attributionMode), 3);
    assert.equal(Number((authorizedEvent?.args as any).fundingMode), 0);

    assert.equal(await beforePlugin.read.callCount(), 2n);
    assert.equal(await afterPlugin.read.callCount(), 2n);

    const recordId = await getRecordId(payload.inputs[0], accounts.User2.account.address);
    const record = await contracts.ETS.read.getTaggingRecordFromId([recordId]);
    assert.equal(record[0].length, 2);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 3);

    await contracts.ETSChannel.write.removePlugin([beforePlugin.address], { account: channelOwner });
    await contracts.ETSChannel.write.removePlugin([afterPlugin.address], { account: channelOwner });
  });

  it("keeps fresh factory channels API-locked while still allowing IMPLICIT_SELF direct calls", async () => {
    const freshChannel = contracts.secondChannel;
    const freshChannelAddress = freshChannel.address;
    const policy = contracts.ChannelApiPolicyPlugin;

    assert.equal((await freshChannel.read.channelApiPolicy()).toLowerCase(), policy.address.toLowerCase());
    assert.equal(await policy.read.isInstalled([freshChannelAddress]), true);
    assert.equal(await policy.read.apiEnabled([freshChannelAddress]), false);
    assert.equal(await policy.read.isFundingModeEnabled([freshChannelAddress, 1]), false);
    assert.equal(await policy.read.isFundingModeEnabled([freshChannelAddress, 2]), false);
    assert.equal(await policy.read.isAttributionModeAccepted([freshChannelAddress, 0]), false);
    assert.equal(await policy.read.isAttributionModeAccepted([freshChannelAddress, 1]), false);
    assert.equal(await policy.read.isAttributionModeAccepted([freshChannelAddress, 2]), false);
    assert.equal(await policy.read.isAttributionModeAccepted([freshChannelAddress, 3]), true);

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/fresh-channel-implicit-self",
          tagStrings: ["#FreshImplicitSelf"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 3,
      tagger: accounts.User3.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy, freshChannelAddress),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000001801",
      deadline: await nextDeadline(),
      channelAddress: freshChannelAddress,
    });

    const quote = await freshChannel.read.quoteAuthorizedRequest([prepared.args, payload]);
    assert.equal(quote.protocolFeeWei, taggingFee);
    assert.equal(quote.totalFeeWei, taggingFee);
    assert.equal(quote.recordCount, 1);
    assert.equal(quote.totalTags, 1);
    assert.equal(quote.maxTagsPerRecordSeen, 1);

    await freshChannel.write.deposit({
      account: channelOwner,
      value: quote.totalFeeWei,
    });

    const txHash = await freshChannel.write.applyTags([prepared.args, payload, emptyAuth], {
      account: accounts.User3.account,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });

    const policyLogs = parseEventLogs({ abi: policy.abi, logs: receipt.logs });
    const authorizedEvent = policyLogs.find((log) => log.eventName === "RequestAuthorized");
    assert.ok(authorizedEvent, "RequestAuthorized should be emitted");
    assert.equal(Number((authorizedEvent?.args as any).attributionMode), 3);
    assert.equal(Number((authorizedEvent?.args as any).fundingMode), 0);

    const recordId = await getRecordId(payload.inputs[0], accounts.User3.account.address, freshChannelAddress);
    const record = await contracts.ETS.read.getTaggingRecordFromId([recordId]);
    assert.equal(record[0].length, 1);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 3);
  });

  it("allows a third party to submit a tagger-signed sponsored SELF request", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/sponsored-self",
          tagStrings: ["#SponsoredSelf"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002001",
      deadline: await nextDeadline(),
    });
    const requestSignature = await signRequest(accounts.User2, prepared.typed);
    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: quote.totalFeeWei,
    });

    const txHash = await contracts.ETSChannel.write.applyTags(
      [
        prepared.args,
        payload,
        {
          requestSignature,
          delegation: emptyDelegation,
          delegationSignature: "0x",
        },
      ],
      { account: accounts.User3.account },
    );
    await publicClient.waitForTransactionReceipt({ hash: txHash });

    const recordId = await getRecordId(payload.inputs[0], accounts.User2.account.address);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 2);
  });

  it("allows sponsored ASSERTED requests from an authorized channel signer with quote parity", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 0, true], { account: channelOwner });
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
      account: channelOwner,
    });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/asserted-sponsored",
          tagStrings: ["#AssertedSponsored"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 0,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002101",
      deadline: await nextDeadline(),
    });
    const authorization = await authorizationForMode({
      policy,
      prepared,
      resolvedMode: "ASSERTED",
      requestSigner: accounts.User3,
    });
    const execution = await executeAuthorized({
      label: "asserted-sponsored-apply",
      method: "applyTags",
      policy,
      requestArgs: prepared.args,
      payload,
      auth: authorization.auth,
      sender: authorization.submitter,
    });

    assert.equal(Number((execution.authorizedEvent.args as any).attributionMode), 0);
    assert.equal(Number((execution.authorizedEvent.args as any).fundingMode), 2);

    const createdEvent = expectEvent(execution.etsLogs, "TaggingRecordCreatedV2");
    assert.equal((createdEvent.args as any).channel.toLowerCase(), channel.toLowerCase());
    assert.equal((createdEvent.args as any).tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
    assert.equal(Number((createdEvent.args as any).attributionMode), 0);

    const recordId = await getRecordId(payload.inputs[0], accounts.User2.account.address);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 0);
  });

  it("allows router-funded SELF requests from an allowlisted submitter with quote parity", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 1, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    const routerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addRouterSubmitter([channel, accounts.User3.account.address, routerValidUntil], {
      account: channelOwner,
    });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/self-router",
          tagStrings: ["#SelfRouter"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002102",
      deadline: await nextDeadline(),
    });
    const authorization = await authorizationForMode({
      policy,
      prepared,
      resolvedMode: "SELF",
      submitter: accounts.User3,
    });
    const execution = await executeAuthorized({
      label: "self-router-apply",
      method: "applyTags",
      policy,
      requestArgs: prepared.args,
      payload,
      auth: authorization.auth,
      sender: authorization.submitter,
    });

    assert.equal(Number((execution.authorizedEvent.args as any).attributionMode), 2);
    assert.equal(Number((execution.authorizedEvent.args as any).fundingMode), 1);

    const recordId = await getRecordId(payload.inputs[0], accounts.User2.account.address);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 2);
  });

  it("supports successful replaceTags and removeTags on the unified path", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const createPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/replace-remove-success",
          tagStrings: ["#ReplaceStartOne", "#ReplaceStartTwo"],
          recordType: "bookmark",
        },
      ]),
    };
    const createRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: createPayload,
      maxTotalFeeWei: taggingFee * 2n,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002103",
      deadline: await nextDeadline(),
    });
    const createAuthorization = await authorizationForMode({
      policy,
      prepared: createRequest,
      resolvedMode: "SELF",
    });
    await executeAuthorized({
      label: "self-sponsored-create",
      method: "applyTags",
      policy,
      requestArgs: createRequest.args,
      payload: createPayload,
      auth: createAuthorization.auth,
      sender: createAuthorization.submitter,
    });

    const recordId = await getRecordId(createPayload.inputs[0], accounts.User2.account.address);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 2);

    const replacePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/replace-remove-success",
          tagStrings: ["#ReplaceNext"],
          recordType: "bookmark",
        },
      ]),
    };
    const replaceRequest = await prepareRequest({
      action: 1,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: replacePayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002104",
      deadline: await nextDeadline(),
    });
    const replaceAuthorization = await authorizationForMode({
      policy,
      prepared: replaceRequest,
      resolvedMode: "SELF",
    });
    const replaceExecution = await executeAuthorized({
      label: "self-sponsored-replace",
      method: "replaceTags",
      policy,
      requestArgs: replaceRequest.args,
      payload: replacePayload,
      auth: replaceAuthorization.auth,
      sender: replaceAuthorization.submitter,
    });

    const replaceEvents = replaceExecution.etsLogs.filter((log) => log.eventName === "TaggingRecordUpdated");
    assert.equal(replaceEvents.length, 2);
    assert.equal(
      replaceEvents.every((log) => (log.args as any).taggingRecordId === recordId),
      true,
    );
    assert.equal(
      replaceEvents.some((log) => Number((log.args as any).action) === 2),
      true,
    );
    assert.equal(
      replaceEvents.some((log) => Number((log.args as any).action) === 0),
      true,
    );
    assert.equal((await contracts.ETS.read.getTaggingRecordFromId([recordId]))[0].length, 1);

    const removePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/replace-remove-success",
          tagStrings: ["#ReplaceNext"],
          recordType: "bookmark",
        },
      ]),
    };
    const removeRequest = await prepareRequest({
      action: 2,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: removePayload,
      maxTotalFeeWei: 0n,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002105",
      deadline: await nextDeadline(),
    });
    const removeAuthorization = await authorizationForMode({
      policy,
      prepared: removeRequest,
      resolvedMode: "SELF",
    });
    const removeExecution = await executeAuthorized({
      label: "self-sponsored-remove",
      method: "removeTags",
      policy,
      requestArgs: removeRequest.args,
      payload: removePayload,
      auth: removeAuthorization.auth,
      sender: removeAuthorization.submitter,
    });

    const removeEvent = expectEvent(removeExecution.etsLogs, "TaggingRecordUpdated");
    assert.equal((removeEvent.args as any).taggingRecordId, recordId);
    assert.equal(Number((removeEvent.args as any).action), 2);
    assert.equal((await contracts.ETS.read.getTaggingRecordFromId([recordId]))[0].length, 0);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 2);
  });

  it("supports delegated writes from an authorized signer with a tagger delegation envelope", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 1, true], { account: channelOwner });
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
      account: channelOwner,
    });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/delegated",
          tagStrings: ["#DelegatedWrite"],
          recordType: "bookmark",
          targetDataVersion: 1,
          targetData: genericWebTargetMetadataBytes,
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 1,
      tagger: accounts.User2.account.address,
      payload,
      // One new tag plus the per-input target-data fee for the v1 envelope.
      maxTotalFeeWei: taggingFee + targetDataFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000003001",
      deadline: await nextDeadline(),
    });
    const preparedDelegation = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: await policy.read.taggerEpoch([accounts.User2.account.address]),
    });
    const requestSignature = await signRequest(accounts.User3, prepared.typed);
    const delegationSignature = await signDelegation(accounts.User2, policy.address, preparedDelegation.typed);
    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: quote.totalFeeWei,
    });

    const txHash = await contracts.ETSChannel.write.applyTags(
      [
        prepared.args,
        payload,
        {
          requestSignature,
          delegation: preparedDelegation.args,
          delegationSignature,
        },
      ],
      { account: accounts.User4.account },
    );
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });

    const recordId = await getRecordId(payload.inputs[0], accounts.User2.account.address);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 1);

    // The delegated observation is attributed to the tagger, not the
    // authorized signer or the submitter, with the resolved DELEGATED mode.
    const observations = parseEventLogs({
      abi: contracts.ETSTarget.abi,
      logs: receipt.logs,
      eventName: "TargetDataObserved",
    }) as any[];
    assert.equal(observations.length, 1);
    assert.equal(Number(observations[0].args.attributionMode), 1);
    assert.equal(observations[0].args.tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
    assert.equal(observations[0].args.targetData, genericWebTargetMetadataBytes);
  });

  it("rejects replaying a delegation-domain signature as the request signature", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/delegation-replay-request",
          tagStrings: ["#DelegationReplayRequest"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000006001",
      deadline: await nextDeadline(),
    });
    const preparedDelegation = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: await policy.read.taggerEpoch([accounts.User2.account.address]),
    });
    const delegationSignature = await signDelegation(accounts.User2, policy.address, preparedDelegation.typed);
    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: quote.totalFeeWei,
    });

    try {
      await contracts.ETSChannel.write.applyTags(
        [
          prepared.args,
          payload,
          {
            requestSignature: delegationSignature,
            delegation: emptyDelegation,
            delegationSignature: "0x",
          },
        ],
        { account: accounts.User3.account },
      );
      assert.fail("Should have reverted");
    } catch (error: any) {
      assert.ok(
        error.message.includes("SignerNotAuthorized") || error.message.includes("SignatureInvalid"),
        "Delegation-domain signature must not authorize an ETSChannel request",
      );
    }
  });

  it("rejects replaying an ETSChannel request signature as the delegation signature", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 1, true], { account: channelOwner });
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
      account: channelOwner,
    });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/request-replay-delegation",
          tagStrings: ["#RequestReplayDelegation"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 1,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000006002",
      deadline: await nextDeadline(),
    });
    const preparedDelegation = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: await policy.read.taggerEpoch([accounts.User2.account.address]),
    });
    const requestSignature = await signRequest(accounts.User3, prepared.typed);
    const quote = await contracts.ETSChannel.read.quoteAuthorizedRequest([prepared.args, payload]);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: quote.totalFeeWei,
    });

    try {
      await contracts.ETSChannel.write.applyTags(
        [
          prepared.args,
          payload,
          {
            requestSignature,
            delegation: preparedDelegation.args,
            delegationSignature: requestSignature,
          },
        ],
        { account: accounts.User4.account },
      );
      assert.fail("Should have reverted");
    } catch (error: any) {
      assert.ok(
        error.message.includes("DelegationInvalid") || error.message.includes("SignatureInvalid"),
        "ETSChannel request signature must not authorize a ChannelApiPolicyPlugin delegation",
      );
    }
  });

  it("invalidates previously granted delegations across multiple channels after bumpEpoch", async () => {
    const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
    await assignPolicy(contracts.ETSChannel, policy);
    await assignPolicy(contracts.secondChannel, policy);

    const configuredChannels = [contracts.ETSChannel.address, contracts.secondChannel.address];
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);

    for (const channelAddress of configuredChannels) {
      await policy.write.setApiEnabled([channelAddress, true], { account: channelOwner });
      await policy.write.setFundingMode([channelAddress, 2, true], { account: channelOwner });
      await policy.write.setAttributionMode([channelAddress, 1, true], { account: channelOwner });
      await policy.write.addSigner([channelAddress, accounts.User3.account.address, signerValidUntil], {
        account: channelOwner,
      });
    }

    const initialEpoch = await policy.read.taggerEpoch([accounts.User2.account.address]);
    const firstPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/multi-channel-before-bump",
          tagStrings: ["#BeforeBump"],
          recordType: "bookmark",
        },
      ]),
    };

    const firstRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 1,
      tagger: accounts.User2.account.address,
      payload: firstPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy, contracts.ETSChannel.address),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000007001",
      deadline: await nextDeadline(),
      channelAddress: contracts.ETSChannel.address,
    });
    const firstDelegation = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: initialEpoch,
      channelAddress: contracts.ETSChannel.address,
    });
    const firstRequestSignature = await signRequest(accounts.User3, firstRequest.typed);
    const firstDelegationSignature = await signDelegation(accounts.User2, policy.address, firstDelegation.typed);
    const firstQuote = await contracts.ETSChannel.read.quoteAuthorizedRequest([firstRequest.args, firstPayload]);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: firstQuote.totalFeeWei,
    });
    await contracts.ETSChannel.write.applyTags(
      [
        firstRequest.args,
        firstPayload,
        {
          requestSignature: firstRequestSignature,
          delegation: firstDelegation.args,
          delegationSignature: firstDelegationSignature,
        },
      ],
      { account: accounts.User4.account },
    );

    const balanceBefore = await publicClient.getBalance({ address: accounts.User2.account.address });
    const bumpTxHash = await policy.write.bumpEpoch({ account: accounts.User2.account });
    const bumpReceipt = await publicClient.waitForTransactionReceipt({ hash: bumpTxHash });
    const balanceAfter = await publicClient.getBalance({ address: accounts.User2.account.address });
    const bumpLogs = parseEventLogs({ abi: policy.abi, logs: bumpReceipt.logs });
    const bumpedEvent = bumpLogs.find((log) => log.eventName === "TaggerEpochBumped");
    assert.ok(bumpedEvent, "TaggerEpochBumped should be emitted");
    assert.equal((bumpedEvent?.args as any).tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
    assert.equal((bumpedEvent?.args as any).newEpoch, 1n);
    console.log(
      "[delegation-diagnostics]",
      JSON.stringify({
        balanceDeltaWei: (balanceBefore - balanceAfter).toString(),
        gasUsed: bumpReceipt.gasUsed.toString(),
        newEpoch: (bumpedEvent?.args as any).newEpoch.toString(),
        tagger: (bumpedEvent?.args as any).tagger,
      }),
    );

    const staleDelegationOne = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: initialEpoch,
      channelAddress: contracts.ETSChannel.address,
    });
    const staleDelegationTwo = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: initialEpoch,
      channelAddress: contracts.secondChannel.address,
    });
    const staleDelegationSignatureOne = await signDelegation(accounts.User2, policy.address, staleDelegationOne.typed);
    const staleDelegationSignatureTwo = await signDelegation(accounts.User2, policy.address, staleDelegationTwo.typed);

    const postBumpCases = [
      {
        channelContract: contracts.ETSChannel,
        channelAddress: contracts.ETSChannel.address,
        clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000007002",
        delegation: staleDelegationOne,
        delegationSignature: staleDelegationSignatureOne,
        payload: {
          inputs: extendInputs([
            {
              targetURI: "https://ets.xyz/unified/multi-channel-after-bump-one",
              tagStrings: ["#AfterBumpOne"],
              recordType: "bookmark",
            },
          ]),
        } as ExtendedTagExecutionPayload,
      },
      {
        channelContract: contracts.secondChannel,
        channelAddress: contracts.secondChannel.address,
        clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000007003",
        delegation: staleDelegationTwo,
        delegationSignature: staleDelegationSignatureTwo,
        payload: {
          inputs: extendInputs([
            {
              targetURI: "https://ets.xyz/unified/multi-channel-after-bump-two",
              tagStrings: ["#AfterBumpTwo"],
              recordType: "bookmark",
            },
          ]),
        } as ExtendedTagExecutionPayload,
      },
    ];

    for (const testCase of postBumpCases) {
      const request = await prepareRequest({
        action: 0,
        attributionModeClaim: 1,
        tagger: accounts.User2.account.address,
        payload: testCase.payload,
        maxTotalFeeWei: taggingFee,
        policyRevision: await currentPolicyRevision(policy, testCase.channelAddress),
        clientRequestId: testCase.clientRequestId,
        deadline: await nextDeadline(),
        channelAddress: testCase.channelAddress,
      });
      const requestSignature = await signRequest(accounts.User3, request.typed);
      const quote = await testCase.channelContract.read.quoteAuthorizedRequest([request.args, testCase.payload]);

      await testCase.channelContract.write.deposit({
        account: channelOwner,
        value: quote.totalFeeWei,
      });

      try {
        await testCase.channelContract.write.applyTags(
          [
            request.args,
            testCase.payload,
            {
              requestSignature,
              delegation: testCase.delegation.args,
              delegationSignature: testCase.delegationSignature,
            },
          ],
          { account: accounts.User4.account },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("DelegationEpochMismatch"));
      }
    }
  });

  it("reverts SubmitterEmergencyDisabled when an emergency-disabled router submitter attempts a SPONSORED write", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const routerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addRouterSubmitter([channel, accounts.User3.account.address, routerValidUntil], {
      account: channelOwner,
    });
    await policy.write.disableRouterSubmitterEmergency([channel, accounts.User3.account.address], {
      account: channelOwner,
    });
    assert.equal(await policy.read.isRouterSubmitterEmergencyDisabled([channel, accounts.User3.account.address]), true);
    assert.equal(
      await policy.read.routerSubmitterValidUntil([channel, accounts.User3.account.address]),
      BigInt(routerValidUntil),
    );

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/sponsored-emergency-disabled",
          tagStrings: ["#EmergencyDisabledSponsored"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000004101",
      deadline: await nextDeadline(),
    });
    const requestSignature = await signRequest(accounts.User2, prepared.typed);

    await expectAuthorizedRevert({
      label: "sponsored-emergency-disabled",
      method: "applyTags",
      requestArgs: prepared.args,
      payload,
      auth: {
        requestSignature,
        delegation: emptyDelegation,
        delegationSignature: "0x",
      },
      sender: accounts.User3,
      errorFragment: "SubmitterEmergencyDisabled",
    });
  });

  it("rejects unsigned non-tagger submissions with SubmitterNotAuthorized", async () => {
    const policy = await installPolicy();

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/submitter-fail",
          tagStrings: ["#UnauthorizedSubmitter"],
          recordType: "bookmark",
        },
      ]),
    };

    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 3,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000004001",
      deadline: await nextDeadline(),
    });

    try {
      await contracts.ETSChannel.write.applyTags([prepared.args, payload, emptyAuth], {
        account: accounts.User3.account,
      });
      assert.fail("Should have reverted");
    } catch (error: any) {
      assert.ok(error.message.includes("SubmitterNotAuthorized"));
    }
  });

  it("enforces the provenance floor on weaker follow-up replacements", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const createPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/provenance-floor",
          tagStrings: ["#ProvenanceSelf"],
          recordType: "bookmark",
        },
      ]),
    };

    const createRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: createPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000005001",
      deadline: await nextDeadline(),
    });
    const createSignature = await signRequest(accounts.User2, createRequest.typed);
    const createQuote = await contracts.ETSChannel.read.quoteAuthorizedRequest([createRequest.args, createPayload]);

    await contracts.ETSChannel.write.deposit({
      account: channelOwner,
      value: createQuote.totalFeeWei,
    });
    await contracts.ETSChannel.write.applyTags(
      [
        createRequest.args,
        createPayload,
        {
          requestSignature: createSignature,
          delegation: emptyDelegation,
          delegationSignature: "0x",
        },
      ],
      { account: accounts.User3.account },
    );

    await policy.write.setAttributionMode([channel, 0, true], { account: channelOwner });
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
      account: channelOwner,
    });

    const replacePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/provenance-floor",
          tagStrings: ["#ProvenanceAsserted"],
          recordType: "bookmark",
        },
      ]),
    };

    const replaceRequest = await prepareRequest({
      action: 1,
      attributionModeClaim: 0,
      tagger: accounts.User2.account.address,
      payload: replacePayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000005002",
      deadline: await nextDeadline(),
    });
    const replaceSignature = await signRequest(accounts.User3, replaceRequest.typed);

    try {
      await contracts.ETSChannel.write.replaceTags(
        [
          replaceRequest.args,
          replacePayload,
          {
            requestSignature: replaceSignature,
            delegation: emptyDelegation,
            delegationSignature: "0x",
          },
        ],
        { account: accounts.User4.account },
      );
      assert.fail("Should have reverted");
    } catch (error: any) {
      assert.ok(error.message.includes("ProvenanceFloorViolated"));
    }
  });

  it("surfaces request-envelope mismatches with explicit selectors", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/request-envelope",
          tagStrings: ["#Envelope"],
          recordType: "bookmark",
        },
      ]),
    };
    const baseRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002201",
      deadline: await nextDeadline(),
    });
    const baseAuthorization = await authorizationForMode({
      policy,
      prepared: baseRequest,
      resolvedMode: "SELF",
    });

    const wrongChannelRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002202",
      deadline: await nextDeadline(),
      channelAddress: secondChannel,
    });
    const wrongChannelAuthorization = await authorizationForMode({
      policy,
      prepared: wrongChannelRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "request-channel-mismatch",
      method: "applyTags",
      requestArgs: wrongChannelRequest.args,
      payload,
      auth: wrongChannelAuthorization.auth,
      sender: wrongChannelAuthorization.submitter,
      errorFragment: "RequestChannelMismatch",
    });

    const wrongActionRequest = await prepareRequest({
      action: 1,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002203",
      deadline: await nextDeadline(),
    });
    const wrongActionAuthorization = await authorizationForMode({
      policy,
      prepared: wrongActionRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "request-action-mismatch",
      method: "applyTags",
      requestArgs: wrongActionRequest.args,
      payload,
      auth: wrongActionAuthorization.auth,
      sender: wrongActionAuthorization.submitter,
      errorFragment: "RequestActionMismatch",
    });

    const currentChainId = await publicClient.getChainId();
    const wrongChainRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002204",
      deadline: await nextDeadline(),
    });
    wrongChainRequest.typed.chainId = currentChainId + 1;
    wrongChainRequest.args.chainId = BigInt(currentChainId + 1);
    const wrongChainAuthorization = await authorizationForMode({
      policy,
      prepared: wrongChainRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "request-chain-id-mismatch",
      method: "applyTags",
      requestArgs: wrongChainRequest.args,
      payload,
      auth: wrongChainAuthorization.auth,
      sender: wrongChainAuthorization.submitter,
      errorFragment: "RequestChainIdMismatch",
    });

    const expiredRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002205",
      deadline: Number((await publicClient.getBlock()).timestamp - 1n),
    });
    const expiredAuthorization = await authorizationForMode({
      policy,
      prepared: expiredRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "request-expired",
      method: "applyTags",
      requestArgs: expiredRequest.args,
      payload,
      auth: expiredAuthorization.auth,
      sender: expiredAuthorization.submitter,
      errorFragment: "RequestExpired",
    });

    const mismatchedPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/request-envelope-mismatch",
          tagStrings: ["#EnvelopeMismatch"],
          recordType: "bookmark",
        },
      ]),
    };
    await expectAuthorizedRevert({
      label: "inputs-hash-mismatch",
      method: "applyTags",
      requestArgs: baseRequest.args,
      payload: mismatchedPayload,
      auth: baseAuthorization.auth,
      sender: baseAuthorization.submitter,
      errorFragment: "InputsHashMismatch",
    });

    const feeCeilingRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: 0n,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002206",
      deadline: await nextDeadline(),
    });
    const feeCeilingAuthorization = await authorizationForMode({
      policy,
      prepared: feeCeilingRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "request-fee-ceiling",
      method: "applyTags",
      requestArgs: feeCeilingRequest.args,
      payload,
      auth: feeCeilingAuthorization.auth,
      sender: feeCeilingAuthorization.submitter,
      errorFragment: "RequestFeeCeilingExceeded",
    });
  });

  it("surfaces policy-gating and replay reverts through ETSChannel", async () => {
    const fundingDisabledPolicy = await installPolicy();
    await fundingDisabledPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await fundingDisabledPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const fundingPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/funding-disabled",
          tagStrings: ["#FundingDisabled"],
          recordType: "bookmark",
        },
      ]),
    };
    const fundingRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: fundingPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(fundingDisabledPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002301",
      deadline: await nextDeadline(),
    });
    const fundingAuthorization = await authorizationForMode({
      policy: fundingDisabledPolicy,
      prepared: fundingRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "funding-mode-disabled",
      method: "applyTags",
      requestArgs: fundingRequest.args,
      payload: fundingPayload,
      auth: fundingAuthorization.auth,
      sender: fundingAuthorization.submitter,
      errorFragment: "FundingModeDisabled",
    });

    const attributionDisabledPolicy = await installPolicy();
    await attributionDisabledPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await attributionDisabledPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    const attributionPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/attribution-disabled",
          tagStrings: ["#AttributionDisabled"],
          recordType: "bookmark",
        },
      ]),
    };
    const attributionRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: attributionPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(attributionDisabledPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002302",
      deadline: await nextDeadline(),
    });
    const attributionAuthorization = await authorizationForMode({
      policy: attributionDisabledPolicy,
      prepared: attributionRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "attribution-mode-disabled",
      method: "applyTags",
      requestArgs: attributionRequest.args,
      payload: attributionPayload,
      auth: attributionAuthorization.auth,
      sender: attributionAuthorization.submitter,
      errorFragment: "AttributionModeDisabled",
    });

    const stalePlanPolicy = await installPolicy();
    await stalePlanPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await stalePlanPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await stalePlanPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    const stalePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/stale-plan",
          tagStrings: ["#StalePlan"],
          recordType: "bookmark",
        },
      ]),
    };
    const staleRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: stalePayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(stalePlanPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002303",
      deadline: await nextDeadline(),
    });
    await stalePlanPolicy.write.setRequestSizeLimits([channel, 2, 5, 5], { account: channelOwner });
    const staleAuthorization = await authorizationForMode({
      policy: stalePlanPolicy,
      prepared: staleRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "stale-policy-revision",
      method: "applyTags",
      requestArgs: staleRequest.args,
      payload: stalePayload,
      auth: staleAuthorization.auth,
      sender: staleAuthorization.submitter,
      errorFragment: "StalePolicyRevision",
    });

    const replayPolicy = await installPolicy();
    await replayPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await replayPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await replayPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    const replayPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/replay",
          tagStrings: ["#Replay"],
          recordType: "bookmark",
        },
      ]),
    };
    const replayRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: replayPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(replayPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002304",
      deadline: await nextDeadline(),
    });
    const replayAuthorization = await authorizationForMode({
      policy: replayPolicy,
      prepared: replayRequest,
      resolvedMode: "SELF",
    });
    await executeAuthorized({
      label: "self-sponsored-replay-first",
      method: "applyTags",
      policy: replayPolicy,
      requestArgs: replayRequest.args,
      payload: replayPayload,
      auth: replayAuthorization.auth,
      sender: replayAuthorization.submitter,
    });
    await expectAuthorizedRevert({
      label: "request-hash-replayed",
      method: "applyTags",
      requestArgs: replayRequest.args,
      payload: replayPayload,
      auth: replayAuthorization.auth,
      sender: replayAuthorization.submitter,
      errorFragment: "RequestHashAlreadyConsumed",
    });

    const feeCeilingPolicy = await installPolicy();
    await feeCeilingPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await feeCeilingPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await feeCeilingPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    await feeCeilingPolicy.write.setRiskCaps([channel, taggingFee - 1n, taggingFee * 10n, 3600n], {
      account: channelOwner,
    });
    const feeCapPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/plugin-fee-ceiling",
          tagStrings: ["#PluginFeeCeiling"],
          recordType: "bookmark",
        },
      ]),
    };
    const feeCapRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: feeCapPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(feeCeilingPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002305",
      deadline: await nextDeadline(),
    });
    const feeCapAuthorization = await authorizationForMode({
      policy: feeCeilingPolicy,
      prepared: feeCapRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "plugin-fee-ceiling",
      method: "applyTags",
      requestArgs: feeCapRequest.args,
      payload: feeCapPayload,
      auth: feeCapAuthorization.auth,
      sender: feeCapAuthorization.submitter,
      errorFragment: "FeeCeilingExceeded",
    });

    const spendCapPolicy = await installPolicy();
    await spendCapPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await spendCapPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await spendCapPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    await spendCapPolicy.write.setRiskCaps([channel, taggingFee, taggingFee - 1n, 3600n], {
      account: channelOwner,
    });
    const spendCapPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/spend-cap",
          tagStrings: ["#SpendCap"],
          recordType: "bookmark",
        },
      ]),
    };
    const spendCapRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: spendCapPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(spendCapPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002306",
      deadline: await nextDeadline(),
    });
    const spendCapAuthorization = await authorizationForMode({
      policy: spendCapPolicy,
      prepared: spendCapRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "spend-cap-exceeded",
      method: "applyTags",
      requestArgs: spendCapRequest.args,
      payload: spendCapPayload,
      auth: spendCapAuthorization.auth,
      sender: spendCapAuthorization.submitter,
      errorFragment: "SpendCapExceeded",
    });

    const requestSizePolicy = await installPolicy();
    await requestSizePolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await requestSizePolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await requestSizePolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    await requestSizePolicy.write.setRequestSizeLimits([channel, 1, 1, 1], { account: channelOwner });
    const requestSizePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/request-size",
          tagStrings: ["#Too", "#Many"],
          recordType: "bookmark",
        },
      ]),
    };
    const requestSizeRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: requestSizePayload,
      maxTotalFeeWei: taggingFee * 2n,
      policyRevision: await currentPolicyRevision(requestSizePolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002307",
      deadline: await nextDeadline(),
    });
    const requestSizeAuthorization = await authorizationForMode({
      policy: requestSizePolicy,
      prepared: requestSizeRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "request-size-exceeded",
      method: "applyTags",
      requestArgs: requestSizeRequest.args,
      payload: requestSizePayload,
      auth: requestSizeAuthorization.auth,
      sender: requestSizeAuthorization.submitter,
      errorFragment: "TagsPerRecordLimitExceeded",
    });
  });

  it("surfaces signer, submitter, and delegation failures with explicit selectors", async () => {
    const signerPolicy = await installPolicy();
    await signerPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await signerPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await signerPolicy.write.setAttributionMode([channel, 0, true], { account: channelOwner });

    const signerPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/signer-not-authorized",
          tagStrings: ["#SignerMissing"],
          recordType: "bookmark",
        },
      ]),
    };
    const signerRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 0,
      tagger: accounts.User2.account.address,
      payload: signerPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(signerPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002401",
      deadline: await nextDeadline(),
    });
    const signerAuthorization = await authorizationForMode({
      policy: signerPolicy,
      prepared: signerRequest,
      resolvedMode: "ASSERTED",
      requestSigner: accounts.User3,
    });
    await expectAuthorizedRevert({
      label: "signer-not-authorized",
      method: "applyTags",
      requestArgs: signerRequest.args,
      payload: signerPayload,
      auth: signerAuthorization.auth,
      sender: signerAuthorization.submitter,
      errorFragment: "SignerNotAuthorized",
    });

    const expiredSignerPolicy = await installPolicy();
    await expiredSignerPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await expiredSignerPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await expiredSignerPolicy.write.setAttributionMode([channel, 0, true], { account: channelOwner });
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 1n);
    await expiredSignerPolicy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
      account: channelOwner,
    });
    const expiredSignerPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/signer-expired",
          tagStrings: ["#SignerExpired"],
          recordType: "bookmark",
        },
      ]),
    };
    const expiredSignerRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 0,
      tagger: accounts.User2.account.address,
      payload: expiredSignerPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(expiredSignerPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002402",
      deadline: await nextDeadline(),
    });
    const expiredSignerAuthorization = await authorizationForMode({
      policy: expiredSignerPolicy,
      prepared: expiredSignerRequest,
      resolvedMode: "ASSERTED",
      requestSigner: accounts.User3,
    });
    await publicClient.request({ method: "evm_increaseTime" as any, params: [2] });
    await publicClient.request({ method: "evm_mine" as any, params: [] });
    await expectAuthorizedRevert({
      label: "signer-expired",
      method: "applyTags",
      requestArgs: expiredSignerRequest.args,
      payload: expiredSignerPayload,
      auth: expiredSignerAuthorization.auth,
      sender: expiredSignerAuthorization.submitter,
      errorFragment: "SignerExpired",
    });

    const revokedSignerPolicy = await installPolicy();
    await revokedSignerPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await revokedSignerPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await revokedSignerPolicy.write.setAttributionMode([channel, 0, true], { account: channelOwner });
    const revokeValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await revokedSignerPolicy.write.addSigner([channel, accounts.User3.account.address, revokeValidUntil], {
      account: channelOwner,
    });
    const revokedPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/signer-revoked",
          tagStrings: ["#SignerRevoked"],
          recordType: "bookmark",
        },
      ]),
    };
    const revokedRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 0,
      tagger: accounts.User2.account.address,
      payload: revokedPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(revokedSignerPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002403",
      deadline: await nextDeadline(),
    });
    const revokedAuthorization = await authorizationForMode({
      policy: revokedSignerPolicy,
      prepared: revokedRequest,
      resolvedMode: "ASSERTED",
      requestSigner: accounts.User3,
    });
    await revokedSignerPolicy.write.removeSigner([channel, accounts.User3.account.address], {
      account: channelOwner,
    });
    await expectAuthorizedRevert({
      label: "signer-revoked",
      method: "applyTags",
      requestArgs: revokedRequest.args,
      payload: revokedPayload,
      auth: revokedAuthorization.auth,
      sender: revokedAuthorization.submitter,
      errorFragment: "SignerNotAuthorized",
    });

    const submitterExpiredPolicy = await installPolicy();
    await submitterExpiredPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await submitterExpiredPolicy.write.setFundingMode([channel, 1, true], { account: channelOwner });
    await submitterExpiredPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    const routerValidUntil = Number((await publicClient.getBlock()).timestamp + 1n);
    await submitterExpiredPolicy.write.addRouterSubmitter([channel, accounts.User3.account.address, routerValidUntil], {
      account: channelOwner,
    });
    const submitterExpiredPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/router-expired",
          tagStrings: ["#RouterExpired"],
          recordType: "bookmark",
        },
      ]),
    };
    const submitterExpiredRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: submitterExpiredPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(submitterExpiredPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002404",
      deadline: await nextDeadline(),
    });
    await publicClient.request({ method: "evm_increaseTime" as any, params: [2] });
    await publicClient.request({ method: "evm_mine" as any, params: [] });
    await expectAuthorizedRevert({
      label: "submitter-expired",
      method: "applyTags",
      requestArgs: submitterExpiredRequest.args,
      payload: submitterExpiredPayload,
      auth: emptyAuth,
      sender: accounts.User3,
      errorFragment: "SubmitterExpired",
    });

    const delegationWrongChannelPolicy = await installPolicy();
    await delegationWrongChannelPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await delegationWrongChannelPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await delegationWrongChannelPolicy.write.setAttributionMode([channel, 1, true], { account: channelOwner });
    const delegationSignerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await delegationWrongChannelPolicy.write.addSigner(
      [channel, accounts.User3.account.address, delegationSignerValidUntil],
      {
        account: channelOwner,
      },
    );
    const delegationWrongChannelPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/delegation-wrong-channel",
          tagStrings: ["#DelegationWrongChannel"],
          recordType: "bookmark",
        },
      ]),
    };
    const delegationWrongChannelRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 1,
      tagger: accounts.User2.account.address,
      payload: delegationWrongChannelPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(delegationWrongChannelPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002405",
      deadline: await nextDeadline(),
    });
    const wrongChannelDelegation = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: await nextDeadline(),
      epoch: await delegationWrongChannelPolicy.read.taggerEpoch([accounts.User2.account.address]),
      channelAddress: secondChannel,
    });
    await expectAuthorizedRevert({
      label: "delegation-invalid-channel",
      method: "applyTags",
      requestArgs: delegationWrongChannelRequest.args,
      payload: delegationWrongChannelPayload,
      auth: {
        requestSignature: await signRequest(accounts.User3, delegationWrongChannelRequest.typed),
        delegation: wrongChannelDelegation.args,
        delegationSignature: await signDelegation(
          accounts.User2,
          delegationWrongChannelPolicy.address,
          wrongChannelDelegation.typed,
        ),
      },
      sender: accounts.User4,
      errorFragment: "DelegationInvalid",
    });

    const delegationExpiredPolicy = await installPolicy();
    await delegationExpiredPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await delegationExpiredPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await delegationExpiredPolicy.write.setAttributionMode([channel, 1, true], { account: channelOwner });
    const delegationExpirySignerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await delegationExpiredPolicy.write.addSigner(
      [channel, accounts.User3.account.address, delegationExpirySignerValidUntil],
      {
        account: channelOwner,
      },
    );
    const delegationExpiredPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/delegation-expired",
          tagStrings: ["#DelegationExpired"],
          recordType: "bookmark",
        },
      ]),
    };
    const delegationExpiredRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 1,
      tagger: accounts.User2.account.address,
      payload: delegationExpiredPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(delegationExpiredPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002406",
      deadline: await nextDeadline(),
    });
    const expiredDelegation = await prepareDelegation({
      tagger: accounts.User2.account.address,
      validUntil: Number((await publicClient.getBlock()).timestamp + 1n),
      epoch: await delegationExpiredPolicy.read.taggerEpoch([accounts.User2.account.address]),
      channelAddress: channel,
    });
    const expiredDelegationAuth = {
      requestSignature: await signRequest(accounts.User3, delegationExpiredRequest.typed),
      delegation: expiredDelegation.args,
      delegationSignature: await signDelegation(
        accounts.User2,
        delegationExpiredPolicy.address,
        expiredDelegation.typed,
      ),
    };
    await publicClient.request({ method: "evm_increaseTime" as any, params: [2] });
    await publicClient.request({ method: "evm_mine" as any, params: [] });
    await expectAuthorizedRevert({
      label: "delegation-expired",
      method: "applyTags",
      requestArgs: delegationExpiredRequest.args,
      payload: delegationExpiredPayload,
      auth: expiredDelegationAuth,
      sender: accounts.User4,
      errorFragment: "DelegationExpired",
    });

    const mismatchPolicy = await installPolicy();
    await mismatchPolicy.write.setApiEnabled([channel, true], { account: channelOwner });
    await mismatchPolicy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await mismatchPolicy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    const mismatchPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/claim-mismatch",
          tagStrings: ["#ClaimMismatch"],
          recordType: "bookmark",
        },
      ]),
    };
    const mismatchRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 0,
      tagger: accounts.User2.account.address,
      payload: mismatchPayload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(mismatchPolicy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002407",
      deadline: await nextDeadline(),
    });
    const mismatchAuthorization = await authorizationForMode({
      policy: mismatchPolicy,
      prepared: mismatchRequest,
      resolvedMode: "SELF",
    });
    await expectAuthorizedRevert({
      label: "attribution-claim-mismatch",
      method: "applyTags",
      requestArgs: mismatchRequest.args,
      payload: mismatchPayload,
      auth: mismatchAuthorization.auth,
      sender: mismatchAuthorization.submitter,
      errorFragment: "SignatureInvalid",
    });
  });

  it("emits joinable record events for multi-record sponsored requests", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    await policy.write.setRequestSizeLimits([channel, 5, 5, 10], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs(
        Array.from({ length: 5 }, (_, index) => ({
          targetURI: `https://ets.xyz/unified/joinable/${index}`,
          tagStrings: [`#Joinable${index}`],
          recordType: "bookmark",
        })),
      ),
    };
    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee * 5n,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002501",
      deadline: await nextDeadline(),
    });
    const authorization = await authorizationForMode({
      policy,
      prepared,
      resolvedMode: "SELF",
    });
    const execution = await executeAuthorized({
      label: "multi-record-joinable",
      method: "applyTags",
      policy,
      requestArgs: prepared.args,
      payload,
      auth: authorization.auth,
      sender: authorization.submitter,
    });

    assert.equal(execution.quote.recordCount, 5);
    const createdEvents = execution.etsLogs.filter((log) => log.eventName === "TaggingRecordCreatedV2");
    assert.equal(createdEvents.length, 5);
    for (const event of createdEvents) {
      assert.equal((event.args as any).channel.toLowerCase(), channel.toLowerCase());
      assert.equal((event.args as any).tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
      assert.equal(Number((event.args as any).attributionMode), 2);
    }
  });

  it("covers the provenance-floor matrix for replaceTags and removeTags across all attribution strengths", async () => {
    const modeCases = [
      { name: "ASSERTED", claim: 0, resolvedMode: "ASSERTED" as const },
      { name: "DELEGATED", claim: 1, resolvedMode: "DELEGATED" as const },
      { name: "SELF", claim: 2, resolvedMode: "SELF" as const },
      { name: "IMPLICIT_SELF", claim: 3, resolvedMode: "IMPLICIT_SELF" as const },
    ];
    const allowedByOrigin: Record<string, Set<string>> = {
      ASSERTED: new Set(["ASSERTED", "DELEGATED", "SELF", "IMPLICIT_SELF"]),
      DELEGATED: new Set(["DELEGATED", "SELF", "IMPLICIT_SELF"]),
      SELF: new Set(["SELF", "IMPLICIT_SELF"]),
      IMPLICIT_SELF: new Set(["SELF", "IMPLICIT_SELF"]),
    };
    const actions = [
      {
        name: "replaceTags",
        method: "replaceTags" as const,
        action: 1,
        nextTags: ["#FloorReplacement"],
        maxTotalFeeWei: taggingFee,
      },
      {
        name: "removeTags",
        method: "removeTags" as const,
        action: 2,
        nextTags: ["#FloorOrigin"],
        maxTotalFeeWei: 0n,
      },
    ];

    for (const actionCase of actions) {
      for (const originMode of modeCases) {
        const policy = await installPolicy();
        await policy.write.setApiEnabled([channel, true], { account: channelOwner });
        await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
        await policy.write.setAttributionMode([channel, 0, true], { account: channelOwner });
        await policy.write.setAttributionMode([channel, 1, true], { account: channelOwner });
        await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
        const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 7200n);
        await policy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
          account: channelOwner,
        });

        for (const requestedMode of modeCases) {
          const targetURI = `https://ets.xyz/unified/floor/${actionCase.name}/${originMode.name}/${requestedMode.name}`;
          const createPayload: ExtendedTagExecutionPayload = {
            inputs: extendInputs([
              {
                targetURI,
                tagStrings: ["#FloorOrigin"],
                recordType: "bookmark",
              },
            ]),
          };
          const createRequest = await prepareRequest({
            action: 0,
            attributionModeClaim: originMode.claim,
            tagger: accounts.User2.account.address,
            payload: createPayload,
            maxTotalFeeWei: taggingFee,
            policyRevision: await currentPolicyRevision(policy),
            clientRequestId: `0x${actionCase.action}${originMode.claim}${requestedMode.claim}`.padEnd(
              66,
              "0",
            ) as `0x${string}`,
            deadline: await nextDeadline(),
          });
          const createAuthorization = await authorizationForMode({
            policy,
            prepared: createRequest,
            resolvedMode: originMode.resolvedMode,
          });
          await executeAuthorized({
            label: `floor-create-${actionCase.name}-${originMode.name}-${requestedMode.name}`,
            method: "applyTags",
            policy,
            requestArgs: createRequest.args,
            payload: createPayload,
            auth: createAuthorization.auth,
            sender: createAuthorization.submitter,
          });

          const modifyPayload: ExtendedTagExecutionPayload = {
            inputs: extendInputs([
              {
                targetURI,
                tagStrings: actionCase.nextTags,
                recordType: "bookmark",
              },
            ]),
          };
          const modifyRequest = await prepareRequest({
            action: actionCase.action,
            attributionModeClaim: requestedMode.claim,
            tagger: accounts.User2.account.address,
            payload: modifyPayload,
            maxTotalFeeWei: actionCase.maxTotalFeeWei,
            policyRevision: await currentPolicyRevision(policy),
            clientRequestId: `0x${originMode.claim}${requestedMode.claim}${actionCase.action}`.padEnd(
              66,
              "f",
            ) as `0x${string}`,
            deadline: await nextDeadline(),
          });
          const modifyAuthorization = await authorizationForMode({
            policy,
            prepared: modifyRequest,
            resolvedMode: requestedMode.resolvedMode,
          });

          if (allowedByOrigin[originMode.name].has(requestedMode.name)) {
            await executeAuthorized({
              label: `floor-allow-${actionCase.name}-${originMode.name}-${requestedMode.name}`,
              method: actionCase.method,
              policy,
              requestArgs: modifyRequest.args,
              payload: modifyPayload,
              auth: modifyAuthorization.auth,
              sender: modifyAuthorization.submitter,
            });
            const recordId = await getRecordId(createPayload.inputs[0], accounts.User2.account.address);
            assert.equal(
              Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])),
              originMode.claim,
            );
          } else {
            await expectAuthorizedRevert({
              label: `floor-deny-${actionCase.name}-${originMode.name}-${requestedMode.name}`,
              method: actionCase.method,
              requestArgs: modifyRequest.args,
              payload: modifyPayload,
              auth: modifyAuthorization.auth,
              sender: modifyAuthorization.submitter,
              errorFragment: "ProvenanceFloorViolated",
            });
          }
        }
      }
    }
  });

  it("rejects replaceTags / removeTags against a non-existent recordId without auto-create", async () => {
    const modeCases = [
      { name: "ASSERTED", claim: 0, resolvedMode: "ASSERTED" as const },
      { name: "DELEGATED", claim: 1, resolvedMode: "DELEGATED" as const },
      { name: "SELF", claim: 2, resolvedMode: "SELF" as const },
      { name: "IMPLICIT_SELF", claim: 3, resolvedMode: "IMPLICIT_SELF" as const },
    ];
    const actions = [
      {
        name: "replaceTags",
        method: "replaceTags" as const,
        action: 1,
        nextTags: ["#NotFoundReplace"],
        maxTotalFeeWei: taggingFee,
      },
      {
        name: "removeTags",
        method: "removeTags" as const,
        action: 2,
        nextTags: ["#NotFoundRemove"],
        maxTotalFeeWei: 0n,
      },
    ];

    for (const actionCase of actions) {
      for (const requestedMode of modeCases) {
        const policy = await installPolicy();
        await policy.write.setApiEnabled([channel, true], { account: channelOwner });
        await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
        await policy.write.setAttributionMode([channel, 0, true], { account: channelOwner });
        await policy.write.setAttributionMode([channel, 1, true], { account: channelOwner });
        await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
        const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 7200n);
        await policy.write.addSigner([channel, accounts.User3.account.address, signerValidUntil], {
          account: channelOwner,
        });

        // Deliberately fresh URI per (action, mode) — never created via applyTags,
        // so the projected recordId does not exist on ETS.
        const targetURI = `https://ets.xyz/unified/floor/notfound/${actionCase.name}/${requestedMode.name}`;
        const projectedRecordId = await getRecordId(
          { targetURI, tagStrings: ["#FloorOrigin"], recordType: "bookmark" },
          accounts.User2.account.address,
        );
        assert.equal(
          await contracts.ETS.read.taggingRecordExists([projectedRecordId]),
          false,
          "precondition: fresh recordId must not exist",
        );

        const modifyPayload: ExtendedTagExecutionPayload = {
          inputs: extendInputs([
            {
              targetURI,
              tagStrings: actionCase.nextTags,
              recordType: "bookmark",
            },
          ]),
        };
        const modifyRequest = await prepareRequest({
          action: actionCase.action,
          attributionModeClaim: requestedMode.claim,
          tagger: accounts.User2.account.address,
          payload: modifyPayload,
          maxTotalFeeWei: actionCase.maxTotalFeeWei,
          policyRevision: await currentPolicyRevision(policy),
          clientRequestId: `0x99${actionCase.action}${requestedMode.claim}`.padEnd(66, "f") as `0x${string}`,
          deadline: await nextDeadline(),
        });
        const modifyAuthorization = await authorizationForMode({
          policy,
          prepared: modifyRequest,
          resolvedMode: requestedMode.resolvedMode,
        });

        await expectAuthorizedRevert({
          label: `floor-notfound-${actionCase.name}-${requestedMode.name}`,
          method: actionCase.method,
          requestArgs: modifyRequest.args,
          payload: modifyPayload,
          auth: modifyAuthorization.auth,
          sender: modifyAuthorization.submitter,
          errorFragment: "TaggingRecordNotFound",
        });

        // Post-condition: the revert must NOT have auto-created the record.
        assert.equal(
          await contracts.ETS.read.taggingRecordExists([projectedRecordId]),
          false,
          "modify on non-existent record must not auto-create",
        );
      }
    }
  });

  it("preserves taggerModifyTags sovereignty after unified authorized writes", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/sovereignty",
          tagStrings: ["#SovereigntyBase"],
          recordType: "bookmark",
        },
      ]),
    };
    const prepared = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002601",
      deadline: await nextDeadline(),
    });
    const authorization = await authorizationForMode({
      policy,
      prepared,
      resolvedMode: "SELF",
    });
    await executeAuthorized({
      label: "sovereignty-origin",
      method: "applyTags",
      policy,
      requestArgs: prepared.args,
      payload,
      auth: authorization.auth,
      sender: authorization.submitter,
    });

    await contracts.ETSChannel.write.getOrCreateTagIds([["#SovereigntyExtra"]], {
      account: accounts.User2.account,
    });
    const extraTagId = await contracts.ETSToken.read.getTagIdByString(["#SovereigntyExtra"]);
    const recordId = await getRecordId(payload.inputs[0], accounts.User2.account.address);
    const txHash = await contracts.ETS.write.taggerModifyTags([recordId, [extraTagId], 0], {
      account: accounts.User2.account,
      value: taggingFee,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const etsLogs = parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs });
    const sovereigntyEvent = expectEvent(etsLogs, "TaggerSelfModified");

    console.log(
      "[authorized-diagnostics]",
      JSON.stringify({
        label: "tagger-modify-tags",
        gasUsed: receipt.gasUsed.toString(),
        blockNumber: receipt.blockNumber.toString(),
        args: normalizeValue(sovereigntyEvent.args ?? {}),
      }),
    );

    assert.equal((sovereigntyEvent.args as any).taggingRecordId, recordId);
    assert.equal((sovereigntyEvent.args as any).tagger.toLowerCase(), accounts.User2.account.address.toLowerCase());
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), 2);
    assert.equal((await contracts.ETS.read.getTaggingRecordFromId([recordId]))[0].length, 2);
  });

  it("runs the unified path with ChannelFee, TaggerGate, RateLimiter, TagFilter, and TargetFilter plugins", async () => {
    const hookChannel = contracts.secondChannel;
    const hookChannelAddress = secondChannel;
    const policy = await installPolicy(hookChannel);
    await policy.write.setApiEnabled([hookChannelAddress, true], { account: channelOwner });
    await policy.write.setFundingMode([hookChannelAddress, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([hookChannelAddress, 2, true], { account: channelOwner });

    const rateLimiter = await viem.deployContract("RateLimiterPlugin", []);
    const tagFilter = await viem.deployContract("TagFilterPlugin", []);
    const targetFilter = await viem.deployContract("TargetFilterPlugin", []);
    await hookChannel.write.installPlugin([rateLimiter.address, 2], { account: channelOwner });
    await hookChannel.write.installPlugin([tagFilter.address, 2], { account: channelOwner });
    await hookChannel.write.installPlugin([targetFilter.address, 2], { account: channelOwner });
    await hookChannel.write.setPluginsEnabled([true], { account: channelOwner });

    await contracts.ChannelFeePlugin.write.setFeePerTag([hookChannelAddress, 1n], { account: channelOwner });
    await contracts.TaggerGatePlugin.write.setMode([hookChannelAddress, 0], { account: channelOwner });
    await contracts.TaggerGatePlugin.write.setListed([hookChannelAddress, accounts.User2.account.address, true], {
      account: channelOwner,
    });
    await rateLimiter.write.setRateLimit([hookChannelAddress, 10, 3600], { account: channelOwner });
    await tagFilter.write.setMode([hookChannelAddress, 0], { account: channelOwner });
    await tagFilter.write.setTagListedBatch([hookChannelAddress, ["#HookOne", "#HookTwo"], [true, true]], {
      account: channelOwner,
    });
    await targetFilter.write.setPrefixes([hookChannelAddress, ["https://ets.xyz/unified/hooks"]], {
      account: channelOwner,
    });

    const applyPayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/hooks/smoke",
          tagStrings: ["#HookOne"],
          recordType: "bookmark",
        },
      ]),
    };
    const applyRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: applyPayload,
      maxTotalFeeWei: taggingFee + 1n,
      policyRevision: await currentPolicyRevision(policy, hookChannelAddress),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002701",
      deadline: await nextDeadline(),
      channelAddress: hookChannelAddress,
    });
    const applyAuthorization = await authorizationForMode({
      policy,
      prepared: applyRequest,
      resolvedMode: "SELF",
    });
    const applyRemainingBefore = await rateLimiter.read.getRemainingTags([
      hookChannelAddress,
      accounts.User2.account.address,
    ]);
    const applyExecution = await executeAuthorized({
      label: "hook-smoke-apply",
      method: "applyTags",
      channelContract: hookChannel,
      policy,
      requestArgs: applyRequest.args,
      payload: applyPayload,
      auth: applyAuthorization.auth,
      sender: applyAuthorization.submitter,
    });
    const applyFeeEvent = expectEvent(
      parseEventLogs({ abi: contracts.ChannelFeePlugin.abi, logs: applyExecution.receipt.logs }),
      "FeeCollected",
    );
    assert.equal((applyFeeEvent.args as any).channel.toLowerCase(), hookChannelAddress.toLowerCase());
    assert.equal((applyFeeEvent.args as any).amount, 1n);
    assert.equal(
      await rateLimiter.read.getRemainingTags([hookChannelAddress, accounts.User2.account.address]),
      applyRemainingBefore - 1n,
    );

    const replacePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/hooks/smoke",
          tagStrings: ["#HookTwo"],
          recordType: "bookmark",
        },
      ]),
    };
    const replaceRequest = await prepareRequest({
      action: 1,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: replacePayload,
      maxTotalFeeWei: taggingFee + 1n,
      policyRevision: await currentPolicyRevision(policy, hookChannelAddress),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002702",
      deadline: await nextDeadline(),
      channelAddress: hookChannelAddress,
    });
    const replaceAuthorization = await authorizationForMode({
      policy,
      prepared: replaceRequest,
      resolvedMode: "SELF",
    });
    const replaceRemainingBefore = await rateLimiter.read.getRemainingTags([
      hookChannelAddress,
      accounts.User2.account.address,
    ]);
    const replaceExecution = await executeAuthorized({
      label: "hook-smoke-replace",
      method: "replaceTags",
      channelContract: hookChannel,
      policy,
      requestArgs: replaceRequest.args,
      payload: replacePayload,
      auth: replaceAuthorization.auth,
      sender: replaceAuthorization.submitter,
    });
    const replaceFeeEvent = expectEvent(
      parseEventLogs({ abi: contracts.ChannelFeePlugin.abi, logs: replaceExecution.receipt.logs }),
      "FeeCollected",
    );
    assert.equal((replaceFeeEvent.args as any).channel.toLowerCase(), hookChannelAddress.toLowerCase());
    assert.equal((replaceFeeEvent.args as any).amount, 1n);
    assert.equal(
      await rateLimiter.read.getRemainingTags([hookChannelAddress, accounts.User2.account.address]),
      replaceRemainingBefore - 1n,
    );

    const removePayload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/hooks/smoke",
          tagStrings: ["#HookTwo"],
          recordType: "bookmark",
        },
      ]),
    };
    const removeRequest = await prepareRequest({
      action: 2,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload: removePayload,
      maxTotalFeeWei: 0n,
      policyRevision: await currentPolicyRevision(policy, hookChannelAddress),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002703",
      deadline: await nextDeadline(),
      channelAddress: hookChannelAddress,
    });
    const removeAuthorization = await authorizationForMode({
      policy,
      prepared: removeRequest,
      resolvedMode: "SELF",
    });
    const removeRemainingBefore = await rateLimiter.read.getRemainingTags([
      hookChannelAddress,
      accounts.User2.account.address,
    ]);
    const removeExecution = await executeAuthorized({
      label: "hook-smoke-remove",
      method: "removeTags",
      channelContract: hookChannel,
      policy,
      requestArgs: removeRequest.args,
      payload: removePayload,
      auth: removeAuthorization.auth,
      sender: removeAuthorization.submitter,
    });
    const removeFeeLogs = parseEventLogs({ abi: contracts.ChannelFeePlugin.abi, logs: removeExecution.receipt.logs });
    assert.equal(
      removeFeeLogs.some((log) => log.eventName === "FeeCollected"),
      false,
    );
    assert.equal(
      await rateLimiter.read.getRemainingTags([hookChannelAddress, accounts.User2.account.address]),
      removeRemainingBefore,
    );
  });

  it("rejects unified-path writes when the channel is paused or platform-locked", async () => {
    const policy = await installPolicy();
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 2, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });

    const payload: ExtendedTagExecutionPayload = {
      inputs: extendInputs([
        {
          targetURI: "https://ets.xyz/unified/paused-or-locked",
          tagStrings: ["#PausedLocked"],
          recordType: "bookmark",
        },
      ]),
    };
    const pausedRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002801",
      deadline: await nextDeadline(),
    });
    const pausedAuthorization = await authorizationForMode({
      policy,
      prepared: pausedRequest,
      resolvedMode: "SELF",
    });

    await contracts.ETSChannel.write.pause([], { account: channelOwner });
    try {
      await contracts.ETSChannel.write.applyTags([pausedRequest.args, payload, pausedAuthorization.auth], {
        account: pausedAuthorization.submitter.account,
      });
      assert.fail("paused-channel should have reverted");
    } catch (error: any) {
      assert.ok(
        error.message.includes("without a reason string") ||
          error.message.includes("unknown RPC error") ||
          error.message.includes("Pausable"),
      );
    }
    await contracts.ETSChannel.write.unpause([], { account: channelOwner });

    const lockedRequest = await prepareRequest({
      action: 0,
      attributionModeClaim: 2,
      tagger: accounts.User2.account.address,
      payload,
      maxTotalFeeWei: taggingFee,
      policyRevision: await currentPolicyRevision(policy),
      clientRequestId: "0x0000000000000000000000000000000000000000000000000000000000002802",
      deadline: await nextDeadline(),
    });
    const lockedAuthorization = await authorizationForMode({
      policy,
      prepared: lockedRequest,
      resolvedMode: "SELF",
    });

    await contracts.ETSAccessControls.write.toggleChannelLock([channel], {
      account: channelOwner,
    });
    await expectAuthorizedRevert({
      label: "locked-channel",
      method: "applyTags",
      requestArgs: lockedRequest.args,
      payload,
      auth: lockedAuthorization.auth,
      sender: lockedAuthorization.submitter,
      errorFragment: "CallerNotChannel",
    });
    await contracts.ETSAccessControls.write.toggleChannelLock([channel], {
      account: channelOwner,
    });
  });
});
