import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AuthorizedTagRequest,
  type RouterExecutionIntent,
  genericWebTargetMetadataBytes,
  hashAuthorizedTagRequest,
  hashExtendedTagExecutionPayload,
  hashTargetData,
  toAuthorizedTagRequestTypedData,
  toRouterExecutionIntentTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { keccak256, parseEther, parseEventLogs, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";

describe("ChannelApiSettlementRouter", async () => {
  const { accounts, contracts, publicClient, viem } = await loadETSCoreFixture();
  const channel = contracts.ETSChannel.address;
  const channelOwner = accounts.ETSPlatform.account;

  let requestCounter = 1n;
  let usdcAuthorizationCounter = 1n;

  const emptyDelegation = {
    version: 0,
    tagger: zeroAddress,
    channel: zeroAddress,
    validUntil: 0n,
    epoch: 0n,
    chainId: 0n,
  } as const;

  function nextRequestId() {
    const requestId = `0x${requestCounter.toString(16).padStart(64, "0")}` as `0x${string}`;
    requestCounter += 1n;
    return requestId;
  }

  function nextAuthorizationNonce() {
    const nonce = `0x${usdcAuthorizationCounter.toString(16).padStart(64, "0")}` as `0x${string}`;
    usdcAuthorizationCounter += 1n;
    return nonce;
  }

  function expectEvent(logs: any[], eventName: string) {
    const matchingLogs = logs.filter((log) => log.eventName === eventName);
    assert.equal(matchingLogs.length, 1, `${eventName} should be emitted exactly once`);
    return matchingLogs[0];
  }

  async function installPolicy() {
    const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
    await contracts.ETSChannel.write.setChannelApiPolicy([policy.address], { account: channelOwner });
    return policy;
  }

  async function addRouterSubmitter(policy: any, routerAddress: `0x${string}`, validUntil?: bigint) {
    const expiry = validUntil ?? (await publicClient.getBlock()).timestamp + 3600n;
    await policy.write.addRouterSubmitter([channel, routerAddress, Number(expiry)], { account: channelOwner });
    return expiry;
  }

  async function configureRouterChannel(policy: any, routerAddress: `0x${string}`) {
    await policy.write.setApiEnabled([channel, true], { account: channelOwner });
    await policy.write.setFundingMode([channel, 1, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel, 2, true], { account: channelOwner });
    await addRouterSubmitter(policy, routerAddress);
  }

  async function seedSwapLiquidity(swapAddress: `0x${string}`, amount = parseEther("10")) {
    await contracts.WETH.write.deposit({
      account: channelOwner,
      value: amount,
    });
    await contracts.WETH.write.transfer([swapAddress, amount], {
      account: channelOwner,
    });
  }

  async function deployRouter(policyAddress: `0x${string}`, swapPath: `0x${string}` = "0x12345678") {
    const usdc = await viem.deployContract("MockUSDCWithAuthorization", []);
    const swap = await viem.deployContract("MockSwapRouter02", []);
    const swapPathHash = keccak256(swapPath);
    const router = await viem.deployContract("ChannelApiSettlementRouter", [
      channelOwner.address,
      usdc.address,
      contracts.WETH.address,
      swap.address,
      policyAddress,
      swapPathHash,
    ]);

    await swap.write.configureTokens([usdc.address, contracts.WETH.address], { account: channelOwner });
    await swap.write.setNextAmountIn([1_500_000n], { account: channelOwner });
    await seedSwapLiquidity(swap.address);

    return { router, usdc, swap, swapPath, swapPathHash };
  }

  async function buildExecution({
    router,
    policy,
    swapPath,
    payer = accounts.User4,
    signer = accounts.User4,
    requestSigner = accounts.User2,
    tagger = accounts.User2.account.address,
    requestAction = 0,
    attributionModeClaim = 2,
    requestSignature,
    requestPolicyRevision,
    requestMaxTotalFeeWei = "1000000000000000000",
    intentPolicyRevision,
    intentNonce = 0n,
    intentDeadline,
    intentChainId,
    usdcValue = 2_500_000n,
    usdcTo,
    usdcValidAfter = 0n,
    usdcValidBefore,
    usdcSignature = "0x1234",
    requestHashOverride,
    targetDataVersion = 0,
    targetData = "0x",
  }: {
    router: any;
    policy: any;
    swapPath: `0x${string}`;
    payer?: any;
    signer?: any;
    requestSigner?: any;
    tagger?: `0x${string}`;
    requestAction?: number;
    attributionModeClaim?: number;
    requestSignature?: `0x${string}`;
    requestPolicyRevision?: bigint;
    requestMaxTotalFeeWei?: string;
    intentPolicyRevision?: bigint;
    intentNonce?: bigint;
    intentDeadline?: number;
    intentChainId?: number;
    usdcValue?: bigint;
    usdcTo?: `0x${string}`;
    usdcValidAfter?: bigint;
    usdcValidBefore?: bigint;
    usdcSignature?: `0x${string}`;
    requestHashOverride?: `0x${string}`;
    /** Spec §3.1 envelope; empty ("no observation") unless a test opts in. */
    targetDataVersion?: number;
    targetData?: `0x${string}`;
  }) {
    const block = await publicClient.getBlock();
    const chainId = await publicClient.getChainId();
    const payload = {
      inputs: [
        {
          targetURI: `https://ets.xyz/router/${requestCounter}`,
          tagStrings: ["#RouterIntentAlpha"],
          recordType: "bookmark",
          targetDataVersion,
          targetData,
        },
      ],
    };

    const effectiveRequestPolicyRevision = requestPolicyRevision ?? (await policy.read.policyRevision([channel]));
    const requestTyped: AuthorizedTagRequest = {
      requestVersion: 1,
      channel,
      action: requestAction,
      attributionModeClaim,
      tagger,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: requestMaxTotalFeeWei,
      deadline: Number(block.timestamp + 3600n),
      chainId,
      clientRequestId: nextRequestId(),
      policyRevision: effectiveRequestPolicyRevision.toString(),
    };

    const resolvedRequestSignature =
      requestSignature ??
      (await requestSigner.signTypedData({
        account: requestSigner.account,
        ...toAuthorizedTagRequestTypedData(requestTyped),
      }));

    const requestHash = requestHashOverride ?? hashAuthorizedTagRequest(requestTyped);
    const effectiveIntentPolicyRevision = intentPolicyRevision ?? effectiveRequestPolicyRevision;
    const routerIntentTyped: RouterExecutionIntent = {
      version: 1,
      payer: payer.account.address,
      channel,
      requestHash,
      swapPathHash: keccak256(swapPath),
      maxUsdcIn: usdcValue.toString(),
      policyRevision: effectiveIntentPolicyRevision.toString(),
      deadline: intentDeadline ?? Number(block.timestamp + 3600n),
      nonce: intentNonce.toString(),
      chainId: intentChainId ?? chainId,
    };

    const payerSignature = await signer.signTypedData({
      account: signer.account,
      ...toRouterExecutionIntentTypedData(router.address, routerIntentTyped),
    });

    return {
      payload,
      auth: {
        requestSignature: resolvedRequestSignature,
        delegation: emptyDelegation,
        delegationSignature: "0x",
      } as const,
      requestArgs: {
        requestVersion: 1,
        channel,
        action: requestTyped.action,
        attributionModeClaim: requestTyped.attributionModeClaim,
        tagger: requestTyped.tagger,
        inputsHash: requestTyped.inputsHash,
        maxTotalFeeWei: BigInt(requestTyped.maxTotalFeeWei),
        deadline: BigInt(requestTyped.deadline),
        chainId: BigInt(requestTyped.chainId),
        clientRequestId: requestTyped.clientRequestId,
        policyRevision: BigInt(requestTyped.policyRevision),
      },
      requestHash,
      usdcAuth: {
        from: payer.account.address,
        to: usdcTo ?? router.address,
        value: usdcValue,
        validAfter: usdcValidAfter,
        validBefore: usdcValidBefore ?? block.timestamp + 7200n,
        nonce: nextAuthorizationNonce(),
        signature: usdcSignature,
      },
      payerIntentArgs: {
        version: 1,
        payer: routerIntentTyped.payer,
        channel: routerIntentTyped.channel,
        requestHash: routerIntentTyped.requestHash,
        swapPathHash: routerIntentTyped.swapPathHash,
        maxUsdcIn: BigInt(routerIntentTyped.maxUsdcIn),
        policyRevision: BigInt(routerIntentTyped.policyRevision),
        deadline: BigInt(routerIntentTyped.deadline),
        nonce: BigInt(routerIntentTyped.nonce),
        chainId: BigInt(routerIntentTyped.chainId),
      },
      payer: payer.account.address,
      payerSignature,
      swapPath,
      tagger,
    };
  }

  async function executeWithRouter({
    router,
    usdc,
    execution,
    mintAmount = 5_000_000n,
  }: {
    router: any;
    usdc: any;
    execution: Awaited<ReturnType<typeof buildExecution>>;
    mintAmount?: bigint;
  }) {
    await usdc.write.mint([execution.payer, mintAmount], { account: accounts.User1.account });

    const before = {
      payerUsdc: await usdc.read.balanceOf([execution.payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
      swapUsdc: await usdc.read.balanceOf([await router.read.SWAP()]),
      channelEth: await publicClient.getBalance({ address: channel }),
      payerNonce: await router.read.currentNonce([execution.payer]),
    };

    const txHash = await router.write.executeWithUSDC(
      [
        channel,
        execution.requestArgs,
        execution.payload,
        execution.auth,
        execution.usdcAuth,
        execution.payerIntentArgs,
        execution.payerSignature,
        execution.swapPath,
      ],
      { account: accounts.User1.account },
    );
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });

    const after = {
      payerUsdc: await usdc.read.balanceOf([execution.payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
      swapUsdc: await usdc.read.balanceOf([await router.read.SWAP()]),
      channelEth: await publicClient.getBalance({ address: channel }),
      payerNonce: await router.read.currentNonce([execution.payer]),
    };

    return {
      receipt,
      before,
      after,
      routerLogs: parseEventLogs({ abi: router.abi, logs: receipt.logs }),
      usdcLogs: parseEventLogs({ abi: usdc.abi, logs: receipt.logs }),
      swapLogs: parseEventLogs({ abi: contracts.MockSwapRouter02.abi, logs: receipt.logs }),
      channelLogs: parseEventLogs({ abi: contracts.ETSChannel.abi, logs: receipt.logs }),
      policyLogs: parseEventLogs({ abi: contracts.ChannelApiPolicyPlugin.abi, logs: receipt.logs }),
      etsLogs: parseEventLogs({ abi: contracts.ETS.abi, logs: receipt.logs }),
      wethLogs: parseEventLogs({ abi: contracts.WETH.abi, logs: receipt.logs }),
      observationLogs: parseEventLogs({
        abi: contracts.ETSTarget.abi,
        logs: receipt.logs,
        eventName: "TargetDataObserved",
      }) as any[],
    };
  }

  async function assertNoUsdcMovementOnFailure({
    router,
    usdc,
    execution,
    expectedMessage,
    mintAmount = 5_000_000n,
  }: {
    router: any;
    usdc: any;
    execution: Awaited<ReturnType<typeof buildExecution>>;
    expectedMessage: string;
    mintAmount?: bigint;
  }) {
    await usdc.write.mint([execution.payer, mintAmount], { account: accounts.User1.account });

    const before = {
      payerUsdc: await usdc.read.balanceOf([execution.payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
      swapUsdc: await usdc.read.balanceOf([await router.read.SWAP()]),
      channelEth: await publicClient.getBalance({ address: channel }),
      payerNonce: await router.read.currentNonce([execution.payer]),
    };

    try {
      await router.write.executeWithUSDC(
        [
          channel,
          execution.requestArgs,
          execution.payload,
          execution.auth,
          execution.usdcAuth,
          execution.payerIntentArgs,
          execution.payerSignature,
          execution.swapPath,
        ],
        { account: accounts.User1.account },
      );
      assert.fail(`Expected ${expectedMessage} revert`);
    } catch (error: any) {
      assert.ok(error.message.includes(expectedMessage), error.message);
    }

    const after = {
      payerUsdc: await usdc.read.balanceOf([execution.payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
      swapUsdc: await usdc.read.balanceOf([await router.read.SWAP()]),
      channelEth: await publicClient.getBalance({ address: channel }),
      payerNonce: await router.read.currentNonce([execution.payer]),
    };

    assert.deepEqual(after, before);
  }

  it("pins all chain-specific dependencies at deploy time", async () => {
    const policy = await installPolicy();
    const { router, usdc, swap, swapPathHash } = await deployRouter(policy.address);

    assert.equal((await router.read.USDC()).toLowerCase(), usdc.address.toLowerCase());
    assert.equal((await router.read.WETH()).toLowerCase(), contracts.WETH.address.toLowerCase());
    assert.equal((await router.read.SWAP()).toLowerCase(), swap.address.toLowerCase());
    assert.equal((await router.read.POLICY()).toLowerCase(), policy.address.toLowerCase());
    assert.equal(await router.read.SWAP_PATH_HASH(), swapPathHash);
  });

  it("executes the full atomic router flow, refunds residual USDC, and emits settlement-payer events", async () => {
    const policy = await installPolicy();
    const { router, usdc, swap, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);
    await swap.write.setNextAmountIn([1_750_000n], { account: channelOwner });

    const execution = await buildExecution({
      router,
      policy,
      swapPath,
      usdcValue: 2_500_000n,
      targetDataVersion: 1,
      targetData: genericWebTargetMetadataBytes,
    });
    const result = await executeWithRouter({ router, usdc, execution });

    // Router funding carries the signed target data into the same atomic
    // transaction: one SELF observation of the exact bytes (spec §5.3, §6).
    assert.equal(result.observationLogs.length, 1);
    assert.equal(result.observationLogs[0].args.targetData, genericWebTargetMetadataBytes);
    assert.equal(result.observationLogs[0].args.targetDataHash, hashTargetData(genericWebTargetMetadataBytes));
    assert.equal(Number(result.observationLogs[0].args.attributionMode), 2);
    assert.equal(result.observationLogs[0].args.tagger.toLowerCase(), execution.tagger.toLowerCase());
    assert.equal(result.observationLogs[0].args.channel.toLowerCase(), channel.toLowerCase());

    const consumedEvent = expectEvent(result.routerLogs, "RouterExecutionIntentConsumed");
    const routerExecuted = expectEvent(result.routerLogs, "RouterExecuted");
    const swapEvent = expectEvent(result.swapLogs, "ExactOutputCalled");
    const usdcTransferEvents = result.usdcLogs.filter((log) => log.eventName === "Transfer");
    const fundedEvent = expectEvent(result.channelLogs, "ChannelFunded");
    const authorizedEvent = expectEvent(result.policyLogs, "RequestAuthorized");
    const createdEvent = expectEvent(result.etsLogs, "TaggingRecordCreatedV2");
    const wethWithdrawal = expectEvent(result.wethLogs, "Withdrawal");

    const actualCost = 1_750_000n;
    const refundedUsdc = execution.usdcAuth.value - actualCost;
    const payerToRouterTransfer = usdcTransferEvents.find(
      (log) =>
        (log.args as any).from.toLowerCase() === execution.payer.toLowerCase() &&
        (log.args as any).to.toLowerCase() === router.address.toLowerCase(),
    );
    const routerToSwapTransfer = usdcTransferEvents.find(
      (log) =>
        (log.args as any).from.toLowerCase() === router.address.toLowerCase() &&
        (log.args as any).to.toLowerCase() === swap.address.toLowerCase(),
    );
    const refundTransfer = usdcTransferEvents.find(
      (log) =>
        (log.args as any).from.toLowerCase() === router.address.toLowerCase() &&
        (log.args as any).to.toLowerCase() === execution.payer.toLowerCase(),
    );

    assert.equal((consumedEvent.args as any).payer.toLowerCase(), execution.payer.toLowerCase());
    assert.equal((routerExecuted.args as any).channel.toLowerCase(), channel.toLowerCase());
    assert.equal((routerExecuted.args as any).requestHash, execution.requestHash);
    assert.equal((routerExecuted.args as any).payer.toLowerCase(), execution.payer.toLowerCase());
    assert.equal((routerExecuted.args as any).refundedUsdc, refundedUsdc);
    assert.equal((swapEvent.args as any).amountIn, actualCost);
    assert.ok(payerToRouterTransfer);
    assert.ok(routerToSwapTransfer);
    assert.ok(refundTransfer);
    assert.equal((payerToRouterTransfer?.args as any).value, execution.usdcAuth.value);
    assert.equal((routerToSwapTransfer?.args as any).value, actualCost);
    assert.equal((refundTransfer?.args as any).value, refundedUsdc);
    assert.equal((fundedEvent.args as any).amount, (routerExecuted.args as any).totalFeeWei);
    assert.equal((authorizedEvent.args as any).requestHash, execution.requestHash);
    assert.equal((createdEvent.args as any).channel.toLowerCase(), channel.toLowerCase());
    assert.equal((createdEvent.args as any).tagger.toLowerCase(), execution.tagger.toLowerCase());
    assert.equal((wethWithdrawal.args as any).wad, (routerExecuted.args as any).totalFeeWei);
    assert.ok((consumedEvent.logIndex ?? 0) < (routerExecuted.logIndex ?? 0));
    assert.ok((fundedEvent.logIndex ?? 0) < (routerExecuted.logIndex ?? 0));
    assert.ok((authorizedEvent.logIndex ?? 0) < (routerExecuted.logIndex ?? 0));

    assert.equal(result.after.payerUsdc, result.before.payerUsdc - actualCost);
    assert.equal(result.after.routerUsdc, 0n);
    assert.equal(result.after.swapUsdc, result.before.swapUsdc + actualCost);
    assert.equal(result.after.channelEth, result.before.channelEth);
    assert.equal(result.after.payerNonce, result.before.payerNonce + 1n);

    console.log(
      "[router-diagnostics]",
      JSON.stringify({
        label: "atomic-happy-path",
        gasUsed: result.receipt.gasUsed.toString(),
        txHash: result.receipt.transactionHash,
        totalFeeWei: (routerExecuted.args as any).totalFeeWei.toString(),
        actualUsdcCost: actualCost.toString(),
        refundedUsdc: refundedUsdc.toString(),
      }),
    );
  });

  it("replay-protects the per-payer nonce counter after a successful execution", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);

    const execution = await buildExecution({ router, policy, swapPath });
    await executeWithRouter({ router, usdc, execution });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution,
      expectedMessage: "NonceMismatch",
    });
  });

  it("rejects mismatched or unsafe execution shells before any token movement", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({ router, policy, swapPath, requestSignature: "0x" }),
      expectedMessage: "RequestSignatureRequired",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        signer: accounts.User3,
      }),
      expectedMessage: "PayerSignatureInvalid",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        usdcTo: channel,
      }),
      expectedMessage: "UsdcAuthorizationTargetMismatch",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        requestHashOverride: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      }),
      expectedMessage: "RequestHashMismatch",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        usdcValue: 3_300_000n,
      }).then(async (execution) => ({
        ...execution,
        payerIntentArgs: {
          ...execution.payerIntentArgs,
          maxUsdcIn: 4_400_000n,
        },
        payerSignature: await accounts.User4.signTypedData({
          account: accounts.User4.account,
          ...toRouterExecutionIntentTypedData(router.address, {
            version: 1,
            payer: execution.payer,
            channel,
            requestHash: execution.requestHash,
            swapPathHash: execution.payerIntentArgs.swapPathHash,
            maxUsdcIn: "4400000",
            policyRevision: execution.payerIntentArgs.policyRevision.toString(),
            deadline: Number(execution.payerIntentArgs.deadline),
            nonce: execution.payerIntentArgs.nonce.toString(),
            chainId: Number(execution.payerIntentArgs.chainId),
          }),
        }),
      })),
      expectedMessage: "MaxUsdcInMismatch",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath: "0xdeadbeef",
      }),
      expectedMessage: "SwapPathHashMismatch",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        intentPolicyRevision: (await policy.read.policyRevision([channel])) + 1n,
      }),
      expectedMessage: "StalePolicyRevision",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        requestPolicyRevision: (await policy.read.policyRevision([channel])) + 1n,
        intentPolicyRevision: await policy.read.policyRevision([channel]),
      }),
      expectedMessage: "StalePolicyRevision",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        intentDeadline: Number((await publicClient.getBlock()).timestamp - 1n),
      }),
      expectedMessage: "PayerIntentExpired",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({
        router,
        policy,
        swapPath,
        intentChainId: (await publicClient.getChainId()) + 1,
      }),
      expectedMessage: "PayerIntentChainIdMismatch",
    });
  });

  it("reverts atomically when the EIP-3009 authorization is expired", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);

    const execution = await buildExecution({
      router,
      policy,
      swapPath,
      usdcValidBefore: (await publicClient.getBlock()).timestamp,
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution,
      expectedMessage: "AuthorizationExpired",
    });
  });

  it("reverts atomically when the swap would exceed maxUsdcIn", async () => {
    const policy = await installPolicy();
    const { router, usdc, swap, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);
    await swap.write.setNextAmountIn([3_000_000n], { account: channelOwner });

    const execution = await buildExecution({
      router,
      policy,
      swapPath,
      usdcValue: 2_500_000n,
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution,
      expectedMessage: "MaxUsdcInMismatch",
    });
  });

  it("reverts atomically when channel.applyTags hits the request fee ceiling", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);

    const execution = await buildExecution({
      router,
      policy,
      swapPath,
      requestMaxTotalFeeWei: "1",
    });

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution,
      expectedMessage: "RequestFeeCeilingExceeded",
    });
  });

  it("fails closed when the router is not allowlisted or the allowlist entry is expired", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({ router, policy, swapPath }),
      expectedMessage: "RouterSubmitterNotAuthorized",
    });

    const expiredAt = (await publicClient.getBlock()).timestamp - 1n;
    await addRouterSubmitter(policy, router.address, expiredAt);

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({ router, policy, swapPath }),
      expectedMessage: "RouterSubmitterExpired",
    });
  });

  it("rejects router calls when the channel is wired to a different policy singleton", async () => {
    const channelPolicy = await installPolicy();
    const routerPolicy = await viem.deployContract("ChannelApiPolicyPlugin", []);
    const { router, usdc, swapPath } = await deployRouter(routerPolicy.address);
    await configureRouterChannel(channelPolicy, router.address);

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({ router, policy: channelPolicy, swapPath }),
      expectedMessage: "ChannelApiPolicyMismatch",
    });
  });

  it("exposes only the owner-controlled emergency pause surface", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);

    try {
      await router.write.pause({ account: accounts.User2.account });
      assert.fail("Expected only-owner pause revert");
    } catch (error: any) {
      assert.ok(error.message.includes("Ownable"), error.message);
    }

    await router.write.pause({ account: channelOwner });
    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: await buildExecution({ router, policy, swapPath }),
      expectedMessage: "RouterPaused",
    });

    await router.write.unpause({ account: channelOwner });
    const execution = await buildExecution({ router, policy, swapPath });
    const result = await executeWithRouter({ router, usdc, execution });
    assert.equal(result.after.payerNonce, 1n);
  });

  it("reverts atomically and returns USDC when channel.applyTags callback reverts", async () => {
    const policy = await installPolicy();
    const { router, usdc, swap, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);
    await swap.write.setNextAmountIn([1_750_000n], { account: channelOwner });

    // Sign the request and the router intent BEFORE the channel becomes hostile,
    // mimicking the real-world race: payer authorizes the swap, channel admin
    // pauses the channel (or installs a reverting plugin) before the router lands.
    const execution = await buildExecution({ router, policy, swapPath, usdcValue: 2_500_000n });
    const payer = execution.payer;

    // Pause the channel — applyTags carries `whenNotPaused`, so the callback
    // from ChannelApiSettlementRouter into ETSChannel.applyTags will revert.
    await contracts.ETSChannel.write.pause({ account: channelOwner });
    assert.equal(await contracts.ETSChannel.read.paused(), true);

    // Mint exactly the amount the payer authorized; if the flow is atomic,
    // none of it should move when the channel-side callback reverts.
    await usdc.write.mint([payer, execution.usdcAuth.value], { account: accounts.User1.account });

    const before = {
      payerUsdc: await usdc.read.balanceOf([payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
      swapUsdc: await usdc.read.balanceOf([swap.address]),
      payerNonce: await router.read.currentNonce([payer]),
      requestConsumed: await policy.read.isRequestHashConsumed([channel, execution.requestHash]),
    };

    let reverted = false;
    try {
      await router.write.executeWithUSDC(
        [
          channel,
          execution.requestArgs,
          execution.payload,
          execution.auth,
          execution.usdcAuth,
          execution.payerIntentArgs,
          execution.payerSignature,
          execution.swapPath,
        ],
        { account: accounts.User1.account },
      );
    } catch (_error) {
      reverted = true;
    }
    assert.equal(reverted, true, "executeWithUSDC must revert when channel.applyTags reverts");

    const after = {
      payerUsdc: await usdc.read.balanceOf([payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
      swapUsdc: await usdc.read.balanceOf([swap.address]),
      payerNonce: await router.read.currentNonce([payer]),
      requestConsumed: await policy.read.isRequestHashConsumed([channel, execution.requestHash]),
    };

    assert.equal(after.payerUsdc, before.payerUsdc, "payer USDC must be untouched on revert");
    assert.equal(after.routerUsdc, before.routerUsdc, "router must hold no USDC on revert");
    assert.equal(after.swapUsdc, before.swapUsdc, "swap must not see USDC on revert");
    assert.equal(after.payerNonce, before.payerNonce, "payer intent nonce must not advance on revert");
    assert.equal(after.requestConsumed, before.requestConsumed, "request hash must not be consumed on revert");

    // Restore for any downstream tests that share the singleton channel.
    await contracts.ETSChannel.write.unpause({ account: channelOwner });
  });

  it("refund equals usdcAuth.value - amountIn, never the full balance", async () => {
    const policy = await installPolicy();
    const { router, usdc, swap, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);
    await swap.write.setNextAmountIn([1_750_000n], { account: channelOwner });

    const stranded = 999_999n;
    await usdc.write.mint([router.address, stranded], { account: accounts.User1.account });

    const execution = await buildExecution({ router, policy, swapPath, usdcValue: 2_500_000n });
    const actualCost = 1_750_000n;
    const expectedRefund = execution.usdcAuth.value - actualCost;

    const before = {
      payerUsdc: await usdc.read.balanceOf([execution.payer]),
      routerUsdc: await usdc.read.balanceOf([router.address]),
    };
    assert.equal(before.routerUsdc, stranded);

    const result = await executeWithRouter({ router, usdc, execution });
    const routerExecuted = expectEvent(result.routerLogs, "RouterExecuted");
    assert.equal((routerExecuted.args as any).refundedUsdc, expectedRefund);

    assert.equal(
      result.after.payerUsdc,
      result.before.payerUsdc - actualCost,
      "payer must only receive the swap-delta refund, not the stranded balance",
    );
    assert.equal(result.after.routerUsdc, stranded, "stranded USDC must remain on the router");
  });

  it("USDC allowance to SWAP is 0 after a successful swap", async () => {
    const policy = await installPolicy();
    const { router, usdc, swap, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);
    await swap.write.setNextAmountIn([1_750_000n], { account: channelOwner });

    const execution = await buildExecution({ router, policy, swapPath, usdcValue: 2_500_000n });
    await executeWithRouter({ router, usdc, execution });

    const allowance = await usdc.read.allowance([router.address, swap.address]);
    assert.equal(allowance, 0n, "router must reset SWAP allowance to 0 after swap");
  });

  it("reverts AuthorizationAlreadyUsed when an EIP-3009 nonce is reused", async () => {
    const policy = await installPolicy();
    const { router, usdc, swapPath } = await deployRouter(policy.address);
    await configureRouterChannel(policy, router.address);

    const firstExecution = await buildExecution({ router, policy, swapPath });
    await executeWithRouter({ router, usdc, execution: firstExecution });

    const reusedNonce = firstExecution.usdcAuth.nonce;
    const replayExecution = await buildExecution({ router, policy, swapPath, intentNonce: 1n });
    replayExecution.usdcAuth.nonce = reusedNonce;

    await assertNoUsdcMovementOnFailure({
      router,
      usdc,
      execution: replayExecution,
      expectedMessage: "AuthorizationAlreadyUsed",
    });
  });

  it("emits ReceivedETH on direct ETH sends", async () => {
    const policy = await installPolicy();
    const { router } = await deployRouter(policy.address);

    const txHash = await accounts.ETSPlatform.sendTransaction({
      to: router.address,
      value: 1_000_000_000_000_000n,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const logs = parseEventLogs({ abi: router.abi, logs: receipt.logs });
    const received = expectEvent(logs, "ReceivedETH");

    assert.equal((received.args as any).from.toLowerCase(), accounts.ETSPlatform.account.address.toLowerCase());
    assert.equal((received.args as any).value, 1_000_000_000_000_000n);
  });
});
