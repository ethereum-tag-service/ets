import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { channelApiHashFixtures, hashAuthorizedTagRequest } from "@ethereum-tag-service/channel-api-types";
import { parseEventLogs, stringToHex } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";

describe("ChannelApiPolicyPlugin", async () => {
  const { accounts, contracts, viem, publicClient } = await loadETSCoreFixture();
  const channel = contracts.ETSChannel.address;
  const secondChannel = contracts.secondChannel.address;
  const channelOwner = accounts.ETSPlatform.account;

  // Fund and impersonate channel contracts so direct validateAndConsume calls
  // can originate from the channel address (msg.sender == _channel guard).
  for (const addr of [channel, secondChannel]) {
    await publicClient.request({
      method: "hardhat_setBalance" as any,
      params: [addr, "0x56BC75E2D63100000"], // 100 ETH
    });
    await publicClient.request({
      method: "hardhat_impersonateAccount" as any,
      params: [addr],
    });
  }

  const ATTRIBUTION = {
    ASSERTED: 0,
    DELEGATED: 1,
    SELF: 2,
    IMPLICIT_SELF: 3,
  } as const;

  const FUNDING = {
    DIRECT: 0,
    ROUTER: 1,
    SPONSORED: 2,
  } as const;

  function normalizeValue(value: unknown) {
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "string" && value.startsWith("0x")) return value.toLowerCase();
    if (Array.isArray(value)) return value.map((entry) => normalizeValue(entry));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, normalizeValue(entry)]));
    }
    return value;
  }

  function expectPolicyEvent(logs: any[], eventName: string) {
    const matchingLogs = logs.filter((log) => log.eventName === eventName);
    assert.equal(matchingLogs.length, 1, `${eventName} should be emitted exactly once`);
    return matchingLogs[0];
  }

  function expectNoPolicyEvent(logs: any[], eventName: string) {
    assert.equal(
      logs.some((log) => log.eventName === eventName),
      false,
      `${eventName} should not be emitted`,
    );
  }

  function assertEventArgs(eventArgs: Record<string, unknown>, expectedArgs: Record<string, unknown>, context: string) {
    for (const [key, expectedValue] of Object.entries(expectedArgs)) {
      assert.deepEqual(normalizeValue(eventArgs[key]), normalizeValue(expectedValue), `${context}.${key} should match`);
    }
  }

  function emitDiagnostics(label: string, receipt: any, event: any, extra: Record<string, unknown> = {}) {
    console.log(
      "[policy-diagnostics]",
      JSON.stringify({
        label,
        eventName: event.eventName,
        gasUsed: receipt.gasUsed.toString(),
        blockNumber: receipt.blockNumber.toString(),
        args: normalizeValue(event.args ?? {}),
        extra: normalizeValue(extra),
      }),
    );
  }

  async function waitForPolicyReceipt(
    policy: any,
    txHash: `0x${string}`,
    expectedEventName?: string,
    expectedArgs: Record<string, unknown> = {},
    label = expectedEventName ?? "policy-tx",
  ) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert.equal(receipt.status, "success");
    assert.equal(receipt.gasUsed > 0n, true, `${label} should consume gas`);

    const logs = parseEventLogs({ abi: policy.abi, logs: receipt.logs });
    if (!expectedEventName) {
      console.log(
        "[policy-diagnostics]",
        JSON.stringify({
          label,
          eventName: "none",
          gasUsed: receipt.gasUsed.toString(),
          blockNumber: receipt.blockNumber.toString(),
        }),
      );
      return { receipt, logs, event: undefined };
    }

    const event = expectPolicyEvent(logs, expectedEventName);
    assert.equal(event.eventName, expectedEventName);
    assertEventArgs(event.args as Record<string, unknown>, expectedArgs, expectedEventName);
    emitDiagnostics(label, receipt, event);
    return { receipt, logs, event };
  }

  function assertPolicyRevisionBump(logs: any[], channelAddress: `0x${string}`, revision: bigint, reason: string) {
    const revisionEvent = expectPolicyEvent(logs, "PolicyRevisionBumped");
    assertEventArgs(
      revisionEvent.args as Record<string, unknown>,
      {
        channel: channelAddress,
        newRevision: revision,
        reasonCode: stringToHex(reason, { size: 32 }),
      },
      "PolicyRevisionBumped",
    );
  }

  async function createChannel(name: string, walletClient = accounts.User4) {
    const txHash = await contracts.ETSChannelFactory.write.addChannel([name], { account: channelOwner });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert.equal(receipt.status, "success");
    const channelAddress = (await contracts.ETSAccessControls.read.getChannelAddressFromName([name])) as `0x${string}`;
    return viem.getContractAt("ETSChannel", channelAddress, {
      client: { wallet: walletClient },
    });
  }

  describe("install", async () => {
    it("initializes locked-down defaults without blocking direct mode primitives", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      const txHash = await policy.write.install([channel], { account: accounts.User2.account });
      const { receipt, event } = await waitForPolicyReceipt(
        policy,
        txHash,
        "ChannelPolicyInstalled",
        {
          channel,
          installer: accounts.User2.account.address,
        },
        "backfill-install",
      );

      assert.equal((event?.args as any).blockNumber, receipt.blockNumber);
      assert.equal(await policy.read.isInstalled([channel]), true);
      assert.equal(await policy.read.apiEnabled([channel]), false);
      assert.equal(await policy.read.isFundingModeEnabled([channel, FUNDING.DIRECT]), true);
      assert.equal(await policy.read.isFundingModeEnabled([channel, FUNDING.ROUTER]), false);
      assert.equal(await policy.read.isFundingModeEnabled([channel, FUNDING.SPONSORED]), false);
      assert.equal(await policy.read.isAttributionModeAccepted([channel, ATTRIBUTION.ASSERTED]), false);
      assert.equal(await policy.read.isAttributionModeAccepted([channel, ATTRIBUTION.DELEGATED]), false);
      assert.equal(await policy.read.isAttributionModeAccepted([channel, ATTRIBUTION.SELF]), false);
      assert.equal(await policy.read.isAttributionModeAccepted([channel, ATTRIBUTION.IMPLICIT_SELF]), true);
      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User2.account.address]), false);
      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User2.account.address]), false);
      assert.equal(await policy.read.policyRevision([channel]), 0n);

      assert.equal(await policy.read.maxRecordsPerRequest([channel]), 1);
      assert.equal(await policy.read.maxTagsPerRecord([channel]), 5);
      assert.equal(await policy.read.maxTagsPerRequest([channel]), 5);

      const [maxFeePerRequestWei, spendWindowConfig, spentInWindowWei] = await Promise.all([
        policy.read.maxFeePerRequestWei([channel]),
        policy.read.spendCapPerWindowWei([channel]),
        policy.read.spentInCurrentWindow([channel]),
      ]);
      assert.equal(maxFeePerRequestWei > 0n, true);
      assert.equal(spendWindowConfig[0] > 0n, true);
      assert.equal(spendWindowConfig[1], 3600n);
      assert.equal(spentInWindowWei, 0n);
    });

    it("covers factory-installed singleton channels and keeps install reruns as no-ops", async () => {
      const singletonPolicy = contracts.ChannelApiPolicyPlugin;
      const thirdChannel = await createChannel("ThirdPolicyFixtureChannel");
      const thirdChannelAddress = thirdChannel.address;

      assert.equal(
        (await contracts.ETSChannel.read.channelApiPolicy()).toLowerCase(),
        singletonPolicy.address.toLowerCase(),
      );
      assert.equal(
        (await contracts.secondChannel.read.channelApiPolicy()).toLowerCase(),
        singletonPolicy.address.toLowerCase(),
      );
      assert.equal((await thirdChannel.read.channelApiPolicy()).toLowerCase(), singletonPolicy.address.toLowerCase());
      assert.equal(await singletonPolicy.read.isInstalled([channel]), true);
      assert.equal(await singletonPolicy.read.isInstalled([secondChannel]), true);
      assert.equal(await singletonPolicy.read.isInstalled([thirdChannelAddress]), true);

      const firstRevision = await singletonPolicy.read.policyRevision([channel]);
      const secondRevision = await singletonPolicy.read.policyRevision([secondChannel]);
      const thirdRevision = await singletonPolicy.read.policyRevision([thirdChannelAddress]);
      const rerunHash = await singletonPolicy.write.install([channel], { account: accounts.User3.account });
      const { logs } = await waitForPolicyReceipt(singletonPolicy, rerunHash, undefined, {}, "factory-install-rerun");

      expectNoPolicyEvent(logs, "ChannelPolicyInstalled");
      assert.equal(await singletonPolicy.read.policyRevision([channel]), firstRevision);
      assert.equal(await singletonPolicy.read.policyRevision([secondChannel]), secondRevision);
      assert.equal(await singletonPolicy.read.policyRevision([thirdChannelAddress]), thirdRevision);
    });
  });

  describe("owner controls", async () => {
    it("requires installation before configuration", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);

      try {
        await policy.write.setApiEnabled([channel, true], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("ChannelNotInstalled"));
      }
    });

    it("restricts setters to the channel owner", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      try {
        await policy.write.setApiEnabled([channel, true], { account: accounts.User2.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("CallerNotChannelOwner"));
      }
    });

    it("emits exact setter events and bumps policyRevision for every policy mutation", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      let expectedRevision = 1n;
      const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 600n);
      const routerValidUntil = Number((await publicClient.getBlock()).timestamp + 1200n);

      const apiTx = await policy.write.setApiEnabled([channel, true], { account: channelOwner });
      const apiResult = await waitForPolicyReceipt(policy, apiTx, "ApiEnabledChanged", { channel }, "set-api-enabled");
      assert.equal((apiResult.event?.args as any).enabled, true);
      assertPolicyRevisionBump(apiResult.logs, channel, expectedRevision, "API_ENABLED");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const fundingTx = await policy.write.setFundingMode([channel, FUNDING.ROUTER, true], { account: channelOwner });
      const fundingResult = await waitForPolicyReceipt(
        policy,
        fundingTx,
        "FundingModeToggled",
        { channel, mode: FUNDING.ROUTER },
        "set-funding-mode",
      );
      assert.equal((fundingResult.event?.args as any).enabled, true);
      assertPolicyRevisionBump(fundingResult.logs, channel, expectedRevision, "FUNDING_MODE");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const attributionTx = await policy.write.setAttributionMode([channel, ATTRIBUTION.SELF, true], {
        account: channelOwner,
      });
      const attributionResult = await waitForPolicyReceipt(
        policy,
        attributionTx,
        "AttributionModeToggled",
        { channel, mode: ATTRIBUTION.SELF },
        "set-attribution-mode",
      );
      assert.equal((attributionResult.event?.args as any).enabled, true);
      assertPolicyRevisionBump(attributionResult.logs, channel, expectedRevision, "ATTRIBUTION_MODE");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const addSignerTx = await policy.write.addSigner([channel, accounts.User2.account.address, signerValidUntil], {
        account: channelOwner,
      });
      const addSignerResult = await waitForPolicyReceipt(
        policy,
        addSignerTx,
        "SignerAdded",
        {
          channel,
          signer: accounts.User2.account.address,
          validUntil: BigInt(signerValidUntil),
        },
        "add-signer",
      );
      assertPolicyRevisionBump(addSignerResult.logs, channel, expectedRevision, "SIGNER_ADDED");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const removeSignerTx = await policy.write.removeSigner([channel, accounts.User2.account.address], {
        account: channelOwner,
      });
      const removeSignerResult = await waitForPolicyReceipt(
        policy,
        removeSignerTx,
        "SignerRemoved",
        {
          channel,
          signer: accounts.User2.account.address,
        },
        "remove-signer",
      );
      assertPolicyRevisionBump(removeSignerResult.logs, channel, expectedRevision, "SIGNER_REMOVED");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const addRouterTx = await policy.write.addRouterSubmitter(
        [channel, accounts.User3.account.address, routerValidUntil],
        { account: channelOwner },
      );
      const addRouterResult = await waitForPolicyReceipt(
        policy,
        addRouterTx,
        "RouterSubmitterAdded",
        {
          channel,
          submitter: accounts.User3.account.address,
          validUntil: BigInt(routerValidUntil),
        },
        "add-router-submitter",
      );
      assertPolicyRevisionBump(addRouterResult.logs, channel, expectedRevision, "ROUTER_SUBMITTER_ADDED");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const emergencyTx = await policy.write.disableRouterSubmitterEmergency(
        [channel, accounts.User3.account.address],
        {
          account: channelOwner,
        },
      );
      const emergencyResult = await waitForPolicyReceipt(
        policy,
        emergencyTx,
        "RouterSubmitterDisabledByEmergency",
        {
          channel,
          submitter: accounts.User3.account.address,
        },
        "router-emergency-disable",
      );
      assertPolicyRevisionBump(emergencyResult.logs, channel, expectedRevision, "ROUTER_EMERGENCY");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const removeRouterTx = await policy.write.removeRouterSubmitter([channel, accounts.User3.account.address], {
        account: channelOwner,
      });
      const removeRouterResult = await waitForPolicyReceipt(
        policy,
        removeRouterTx,
        "RouterSubmitterRemoved",
        {
          channel,
          submitter: accounts.User3.account.address,
        },
        "remove-router-submitter",
      );
      assertPolicyRevisionBump(removeRouterResult.logs, channel, expectedRevision, "ROUTER_SUBMITTER_REMOVED");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const riskCapsTx = await policy.write.setRiskCaps([channel, 9n, 12n, 77n], { account: channelOwner });
      const riskCapsResult = await waitForPolicyReceipt(
        policy,
        riskCapsTx,
        "RiskCapsUpdated",
        { channel },
        "set-risk-caps",
      );
      assertEventArgs(
        riskCapsResult.event?.args as Record<string, unknown>,
        {
          maxFeePerRequestWei: 9n,
          spendCapPerWindowWei: 12n,
          windowSec: 77n,
        },
        "RiskCapsUpdated",
      );
      assertPolicyRevisionBump(riskCapsResult.logs, channel, expectedRevision, "RISK_CAPS");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision++);

      const requestLimitsTx = await policy.write.setRequestSizeLimits([channel, 2, 3, 4], { account: channelOwner });
      const requestLimitsResult = await waitForPolicyReceipt(
        policy,
        requestLimitsTx,
        "RequestSizeLimitsUpdated",
        { channel },
        "set-request-limits",
      );
      assertEventArgs(
        requestLimitsResult.event?.args as Record<string, unknown>,
        {
          maxRecords: 2,
          maxTagsPerRecord: 3,
          maxTags: 4,
        },
        "RequestSizeLimitsUpdated",
      );
      assertPolicyRevisionBump(requestLimitsResult.logs, channel, expectedRevision, "REQUEST_LIMITS");
      assert.equal(await policy.read.policyRevision([channel]), expectedRevision);
    });

    it("does not bump policyRevision for install or bumpEpoch", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);

      const installTx = await policy.write.install([channel], { account: channelOwner });
      const installResult = await waitForPolicyReceipt(
        policy,
        installTx,
        "ChannelPolicyInstalled",
        {
          channel,
          installer: channelOwner.address,
        },
        "install-no-revision-bump",
      );
      expectNoPolicyEvent(installResult.logs, "PolicyRevisionBumped");
      assert.equal(await policy.read.policyRevision([channel]), 0n);

      const balanceBefore = await publicClient.getBalance({ address: accounts.User2.account.address });
      const bumpTx = await policy.write.bumpEpoch({ account: accounts.User2.account });
      const bumpResult = await waitForPolicyReceipt(
        policy,
        bumpTx,
        "TaggerEpochBumped",
        {
          tagger: accounts.User2.account.address,
          newEpoch: 1n,
        },
        "bump-epoch",
      );
      const balanceAfter = await publicClient.getBalance({ address: accounts.User2.account.address });
      emitDiagnostics("bump-epoch-balance", bumpResult.receipt, bumpResult.event, {
        balanceDeltaWei: (balanceBefore - balanceAfter).toString(),
      });
      expectNoPolicyEvent(bumpResult.logs, "PolicyRevisionBumped");
      assert.equal(await policy.read.taggerEpoch([accounts.User2.account.address]), 1n);
      assert.equal(await policy.read.policyRevision([channel]), 0n);
    });

    it("treats DIRECT and IMPLICIT_SELF as non-configurable", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      try {
        await policy.write.setFundingMode([channel, FUNDING.DIRECT, true], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("FundingModeNotConfigurable"));
      }

      try {
        await policy.write.setAttributionMode([channel, ATTRIBUTION.IMPLICIT_SELF, true], { account: channelOwner });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("AttributionModeNotConfigurable"));
      }
    });
  });

  describe("authorization views", async () => {
    it("tracks signer expiry at the exact validUntil boundary and through overlap rotation", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      const firstValidUntil = Number((await publicClient.getBlock()).timestamp + 60n);
      const secondValidUntil = firstValidUntil + 30;
      await policy.write.addSigner([channel, accounts.User2.account.address, firstValidUntil], {
        account: channelOwner,
      });
      await policy.write.addSigner([channel, accounts.User3.account.address, secondValidUntil], {
        account: channelOwner,
      });

      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User2.account.address]), true);
      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User3.account.address]), true);

      const signerBoundaryDelta = firstValidUntil - Number((await publicClient.getBlock()).timestamp);
      assert.equal(signerBoundaryDelta > 0, true);
      await publicClient.request({ method: "evm_increaseTime" as any, params: [signerBoundaryDelta] });
      await publicClient.request({ method: "evm_mine" as any, params: [] });

      assert.equal(
        await policy.read.signerValidUntil([channel, accounts.User2.account.address]),
        BigInt(firstValidUntil),
      );
      assert.equal(
        await policy.read.signerValidUntil([channel, accounts.User3.account.address]),
        BigInt(secondValidUntil),
      );
      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User2.account.address]), true);
      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User3.account.address]), true);

      await publicClient.request({ method: "evm_increaseTime" as any, params: [1] });
      await publicClient.request({ method: "evm_mine" as any, params: [] });

      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User2.account.address]), false);
      assert.equal(await policy.read.isAuthorizedSigner([channel, accounts.User3.account.address]), true);
    });

    it("tracks router submitter expiry at the exact validUntil boundary and through overlap rotation", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      const firstValidUntil = Number((await publicClient.getBlock()).timestamp + 80n);
      const secondValidUntil = firstValidUntil + 40;
      await policy.write.addRouterSubmitter([channel, accounts.User3.account.address, firstValidUntil], {
        account: channelOwner,
      });
      await policy.write.addRouterSubmitter([channel, accounts.User4.account.address, secondValidUntil], {
        account: channelOwner,
      });

      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User3.account.address]), true);
      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User4.account.address]), true);

      const routerBoundaryDelta = firstValidUntil - Number((await publicClient.getBlock()).timestamp);
      assert.equal(routerBoundaryDelta > 0, true);
      await publicClient.request({ method: "evm_increaseTime" as any, params: [routerBoundaryDelta] });
      await publicClient.request({ method: "evm_mine" as any, params: [] });

      assert.equal(
        await policy.read.routerSubmitterValidUntil([channel, accounts.User3.account.address]),
        BigInt(firstValidUntil),
      );
      assert.equal(
        await policy.read.routerSubmitterValidUntil([channel, accounts.User4.account.address]),
        BigInt(secondValidUntil),
      );
      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User3.account.address]), true);
      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User4.account.address]), true);

      await publicClient.request({ method: "evm_increaseTime" as any, params: [1] });
      await publicClient.request({ method: "evm_mine" as any, params: [] });

      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User3.account.address]), false);
      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User4.account.address]), true);
    });

    it("supports router submitter emergency disable without touching other channel state", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });
      await policy.write.install([secondChannel], { account: channelOwner });
      await policy.write.setApiEnabled([channel, true], { account: channelOwner });
      await policy.write.setApiEnabled([secondChannel, true], { account: channelOwner });

      const validUntil = Number((await publicClient.getBlock()).timestamp + 120n);
      await policy.write.addRouterSubmitter([channel, accounts.User3.account.address, validUntil], {
        account: channelOwner,
      });
      await policy.write.addRouterSubmitter([secondChannel, accounts.User3.account.address, validUntil], {
        account: channelOwner,
      });

      const beforeDisableRevision = await policy.read.policyRevision([channel]);
      const disableTx = await policy.write.disableRouterSubmitterEmergency([channel, accounts.User3.account.address], {
        account: channelOwner,
      });
      const disableResult = await waitForPolicyReceipt(
        policy,
        disableTx,
        "RouterSubmitterDisabledByEmergency",
        {
          channel,
          submitter: accounts.User3.account.address,
        },
        "router-emergency-disable-isolation",
      );

      assertPolicyRevisionBump(disableResult.logs, channel, beforeDisableRevision + 1n, "ROUTER_EMERGENCY");
      assert.equal(await policy.read.isRouterSubmitter([channel, accounts.User3.account.address]), false);
      assert.equal(
        await policy.read.routerSubmitterValidUntil([channel, accounts.User3.account.address]),
        BigInt(validUntil),
      );
      assert.equal(await policy.read.isRouterSubmitter([secondChannel, accounts.User3.account.address]), true);
      assert.equal(await policy.read.apiEnabled([channel]), true);
      assert.equal(await policy.read.apiEnabled([secondChannel]), true);
    });
  });

  describe("validateAndConsume", async () => {
    it("authorizes IMPLICIT_SELF on locked-down defaults and records replay state", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      const requestHash = "0x0000000000000000000000000000000000000000000000000000000000000101";
      const txHash = await policy.write.validateAndConsume(
        [channel, requestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, 0, 1n, 1, 5, 5],
        { account: channel },
      );
      const { event } = await waitForPolicyReceipt(
        policy,
        txHash,
        "RequestAuthorized",
        {
          channel,
          requestHash,
        },
        "implicit-self-authorized",
      );

      assert.equal(Number((event?.args as any).attributionMode), ATTRIBUTION.IMPLICIT_SELF);
      assert.equal(Number((event?.args as any).fundingMode), FUNDING.DIRECT);
      assert.equal(await policy.read.isRequestHashConsumed([channel, requestHash]), true);
      assert.equal(await policy.read.spentInCurrentWindow([channel]), 1n);
    });

    it("treats requestHash as the sole replay primitive while distinct clientRequestIds stay independent", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      const baseRequest = {
        ...channelApiHashFixtures[0].request,
        channel,
        chainId: await publicClient.getChainId(),
        policyRevision: "0",
      };
      const firstRequestHash = hashAuthorizedTagRequest(baseRequest);
      const secondRequestHash = hashAuthorizedTagRequest({
        ...baseRequest,
        clientRequestId: "client-request-002",
      });

      assert.notEqual(firstRequestHash, secondRequestHash);

      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [channel, firstRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, 0, 0n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        { channel, requestHash: firstRequestHash },
        "request-hash-first-use",
      );

      try {
        await policy.write.validateAndConsume(
          [channel, firstRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, 0, 0n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("RequestHashAlreadyConsumed"));
      }

      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [channel, secondRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, 0, 0n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        { channel, requestHash: secondRequestHash },
        "request-hash-second-use",
      );

      assert.equal(await policy.read.isRequestHashConsumed([channel, firstRequestHash]), true);
      assert.equal(await policy.read.isRequestHashConsumed([channel, secondRequestHash]), true);
    });

    it("enforces non-IMPLICIT API, funding-mode, and attribution gates in order", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000201", 2, 2, 0, 0n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("ApiDisabled"));
      }

      await policy.write.setApiEnabled([channel, true], { account: channelOwner });

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000202", 2, 2, 1, 0n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("FundingModeDisabled"));
      }

      await policy.write.setFundingMode([channel, FUNDING.SPONSORED, true], { account: channelOwner });

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000203", 2, 2, 2, 0n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("AttributionModeDisabled"));
      }

      await policy.write.setAttributionMode([channel, ATTRIBUTION.SELF, true], { account: channelOwner });

      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000204", 2, 2, 3, 0n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        {
          channel,
          requestHash: "0x0000000000000000000000000000000000000000000000000000000000000204",
        },
        "non-implicit-authorized",
      );
      assert.equal(
        await policy.read.isRequestHashConsumed([
          channel,
          "0x0000000000000000000000000000000000000000000000000000000000000204",
        ]),
        true,
      );
    });

    it("rejects stale policy revisions", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });
      await policy.write.setApiEnabled([channel, true], { account: channelOwner });

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000301", 3, 0, 0, 0n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("StalePolicyRevision"));
      }
    });

    it("enforces request-size limits with typed errors", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });
      await policy.write.setRequestSizeLimits([channel, 1, 2, 3], { account: channelOwner });

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000401", 3, 0, 1, 0n, 2, 2, 3],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("RecordCountLimitExceeded"));
      }

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000402", 3, 0, 1, 0n, 1, 3, 3],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("TagsPerRecordLimitExceeded"));
      }

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000403", 3, 0, 1, 0n, 1, 2, 4],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("TotalTagsLimitExceeded"));
      }
    });

    it("enforces fee ceilings and resets spend windows deterministically", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });
      await policy.write.setRiskCaps([channel, 10n, 12n, 60n], { account: channelOwner });

      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000501", 3, 0, 1, 9n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        {
          channel,
          requestHash: "0x0000000000000000000000000000000000000000000000000000000000000501",
        },
        "spend-window-first",
      );
      assert.equal(await policy.read.spentInCurrentWindow([channel]), 9n);

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000502", 3, 0, 1, 11n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("FeeCeilingExceeded"));
      }

      try {
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000503", 3, 0, 1, 4n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("SpendCapExceeded"));
      }

      await publicClient.request({ method: "evm_increaseTime" as any, params: [61] });
      await publicClient.request({ method: "evm_mine" as any, params: [] });

      assert.equal(await policy.read.spentInCurrentWindow([channel]), 0n);

      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [channel, "0x0000000000000000000000000000000000000000000000000000000000000504", 3, 0, 1, 4n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        {
          channel,
          requestHash: "0x0000000000000000000000000000000000000000000000000000000000000504",
        },
        "spend-window-reset",
      );
      assert.equal(await policy.read.spentInCurrentWindow([channel]), 4n);
    });

    it("keeps singleton per-channel state isolated across three channels with overlapping principals", async () => {
      const policy = contracts.ChannelApiPolicyPlugin;
      const thirdChannel = await createChannel("SingletonPolicyIsolationChannel");
      const thirdChannelAddress = thirdChannel.address;
      await publicClient.request({
        method: "hardhat_setBalance" as any,
        params: [thirdChannelAddress, "0x56BC75E2D63100000"], // 100 ETH
      });
      await publicClient.request({
        method: "hardhat_impersonateAccount" as any,
        params: [thirdChannelAddress],
      });
      const sharedSigner = accounts.User2.account.address;
      const alternateSigner = accounts.User3.account.address;
      const sharedSubmitter = accounts.User4.account.address;
      const now = (await publicClient.getBlock()).timestamp;
      const validUntilA = Number(now + 120n);
      const validUntilB = Number(now + 180n);
      const validUntilC = Number(now + 240n);

      await waitForPolicyReceipt(
        policy,
        await policy.write.addSigner([channel, sharedSigner, validUntilA], { account: channelOwner }),
        "SignerAdded",
        { channel, signer: sharedSigner, validUntil: BigInt(validUntilA) },
        "singleton-signer-a",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.addSigner([secondChannel, sharedSigner, validUntilB], { account: channelOwner }),
        "SignerAdded",
        { channel: secondChannel, signer: sharedSigner, validUntil: BigInt(validUntilB) },
        "singleton-signer-b",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.addSigner([thirdChannelAddress, alternateSigner, validUntilC], {
          account: channelOwner,
        }),
        "SignerAdded",
        { channel: thirdChannelAddress, signer: alternateSigner, validUntil: BigInt(validUntilC) },
        "singleton-signer-c",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.addRouterSubmitter([channel, sharedSubmitter, validUntilA], { account: channelOwner }),
        "RouterSubmitterAdded",
        { channel, submitter: sharedSubmitter, validUntil: BigInt(validUntilA) },
        "singleton-router-a",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.addRouterSubmitter([thirdChannelAddress, sharedSubmitter, validUntilC], {
          account: channelOwner,
        }),
        "RouterSubmitterAdded",
        { channel: thirdChannelAddress, submitter: sharedSubmitter, validUntil: BigInt(validUntilC) },
        "singleton-router-c",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.setRequestSizeLimits([channel, 1, 1, 1], { account: channelOwner }),
        "RequestSizeLimitsUpdated",
        { channel },
        "singleton-limits-a",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.setRequestSizeLimits([secondChannel, 2, 2, 2], { account: channelOwner }),
        "RequestSizeLimitsUpdated",
        { channel: secondChannel },
        "singleton-limits-b",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.setRequestSizeLimits([thirdChannelAddress, 3, 3, 3], { account: channelOwner }),
        "RequestSizeLimitsUpdated",
        { channel: thirdChannelAddress },
        "singleton-limits-c",
      );

      assert.equal(await policy.read.isAuthorizedSigner([channel, sharedSigner]), true);
      assert.equal(await policy.read.isAuthorizedSigner([secondChannel, sharedSigner]), true);
      assert.equal(await policy.read.isAuthorizedSigner([thirdChannelAddress, sharedSigner]), false);
      assert.equal(await policy.read.isAuthorizedSigner([thirdChannelAddress, alternateSigner]), true);
      assert.equal(await policy.read.isRouterSubmitter([channel, sharedSubmitter]), true);
      assert.equal(await policy.read.isRouterSubmitter([secondChannel, sharedSubmitter]), false);
      assert.equal(await policy.read.isRouterSubmitter([thirdChannelAddress, sharedSubmitter]), true);
      assert.equal(await policy.read.maxRecordsPerRequest([channel]), 1);
      assert.equal(await policy.read.maxRecordsPerRequest([secondChannel]), 2);
      assert.equal(await policy.read.maxRecordsPerRequest([thirdChannelAddress]), 3);

      const sharedRequestHash = "0x0000000000000000000000000000000000000000000000000000000000000abc";
      const revisionA = await policy.read.policyRevision([channel]);
      const revisionB = await policy.read.policyRevision([secondChannel]);
      const revisionC = await policy.read.policyRevision([thirdChannelAddress]);

      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [channel, sharedRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, revisionA, 1n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        { channel, requestHash: sharedRequestHash },
        "singleton-consume-a",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [secondChannel, sharedRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, revisionB, 2n, 2, 2, 2],
          { account: secondChannel },
        ),
        "RequestAuthorized",
        { channel: secondChannel, requestHash: sharedRequestHash },
        "singleton-consume-b",
      );
      await waitForPolicyReceipt(
        policy,
        await policy.write.validateAndConsume(
          [thirdChannelAddress, sharedRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, revisionC, 3n, 3, 3, 3],
          { account: thirdChannelAddress },
        ),
        "RequestAuthorized",
        { channel: thirdChannelAddress, requestHash: sharedRequestHash },
        "singleton-consume-c",
      );

      assert.equal(await policy.read.isRequestHashConsumed([channel, sharedRequestHash]), true);
      assert.equal(await policy.read.isRequestHashConsumed([secondChannel, sharedRequestHash]), true);
      assert.equal(await policy.read.isRequestHashConsumed([thirdChannelAddress, sharedRequestHash]), true);
      assert.equal(await policy.read.spentInCurrentWindow([channel]), 1n);
      assert.equal(await policy.read.spentInCurrentWindow([secondChannel]), 2n);
      assert.equal(await policy.read.spentInCurrentWindow([thirdChannelAddress]), 3n);

      try {
        await policy.write.validateAndConsume(
          [channel, sharedRequestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, revisionA, 1n, 1, 1, 1],
          { account: channel },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("RequestHashAlreadyConsumed"));
      }
    });

    it("reverts UnauthorizedCaller when called by an EOA that is not the channel", async () => {
      const policy = await viem.deployContract("ChannelApiPolicyPlugin", []);
      await policy.write.install([channel], { account: channelOwner });

      try {
        await policy.write.validateAndConsume(
          [
            channel,
            "0x0000000000000000000000000000000000000000000000000000000000000601",
            ATTRIBUTION.IMPLICIT_SELF,
            FUNDING.DIRECT,
            0,
            0n,
            1,
            1,
            1,
          ],
          { account: accounts.User2.account },
        );
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("UnauthorizedCaller"));
      }
    });

    it("succeeds when called via the channel itself (ETSChannel.applyTags happy path)", async () => {
      const singletonPolicy = contracts.ChannelApiPolicyPlugin;
      const requestHash = "0x0000000000000000000000000000000000000000000000000000000000000602";
      const policyRevisionBefore = await singletonPolicy.read.policyRevision([channel]);

      await waitForPolicyReceipt(
        singletonPolicy,
        await singletonPolicy.write.validateAndConsume(
          [channel, requestHash, ATTRIBUTION.IMPLICIT_SELF, FUNDING.DIRECT, policyRevisionBefore, 0n, 1, 1, 1],
          { account: channel },
        ),
        "RequestAuthorized",
        { channel, requestHash },
        "channel-impersonated-happy-path",
      );

      assert.equal(await singletonPolicy.read.isRequestHashConsumed([channel, requestHash]), true);
    });
  });
});
