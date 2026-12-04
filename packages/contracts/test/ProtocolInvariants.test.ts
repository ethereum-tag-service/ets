import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APPLY_ACTION,
  type AuthorizedTagRequest,
  type ExtendedTagExecutionPayload,
  REPLACE_ACTION,
  hashExtendedTagExecutionPayload,
  toAuthorizedTagRequestTypedData,
} from "@ethereum-tag-service/channel-api-types";
import { type Abi, parseEventLogs, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { expectCustomError as expectCustomErrorFrom } from "./helpers/customErrors.js";

// Contract enum values: IETS.AttributionMode and IChannelApiPolicy.FundingMode.
const ATTRIBUTION = { ASSERTED: 0, DELEGATED: 1, SELF: 2 } as const;
const FUNDING = { DIRECT: 0, ROUTER: 1, SPONSORED: 2 } as const;

type Address = `0x${string}`;
type RawInput = ExtendedTagExecutionPayload["inputs"][number];

/**
 * A2A = agent-to-agent. The launch path is agent-signed SELF attribution,
 * channel-sponsored funding, and the apply action. Each test below proves one
 * property of that path. Negative cases match the exact custom error and run
 * on their own funded, unconsumed request, so no unrelated revert can satisfy
 * them.
 */
describe("A2A SELF-sponsored protocol invariants", async () => {
  const { accounts, contracts, publicClient, taggingFee } = await loadETSCoreFixture();
  const policy = contracts.ChannelApiPolicyPlugin;
  const channelOwner = accounts.ETSPlatform.account;
  const agent = accounts.User2; // the tagger who signs its own requests
  const submitter = accounts.User3; // broadcasts on the channel's behalf
  const outsider = accounts.User4; // neither the tagger nor a channel signer
  const firstChannel = contracts.ETSChannel;
  const secondChannel = contracts.secondChannel;
  // Errors bubble up from the policy plugin and ETS core through the channel.
  const revertAbi = [...firstChannel.abi, ...policy.abi, ...contracts.ETS.abi] as Abi;
  const expectCustomError = (action: () => Promise<unknown>, errorName: string) =>
    expectCustomErrorFrom(action, errorName, revertAbi);

  const emptyDelegation = {
    version: 0,
    tagger: zeroAddress,
    channel: zeroAddress,
    validUntil: 0n,
    epoch: 0n,
    chainId: 0n,
  } as const;

  for (const channel of [firstChannel, secondChannel]) {
    await policy.write.setApiEnabled([channel.address, true], { account: channelOwner });
    await policy.write.setFundingMode([channel.address, FUNDING.SPONSORED, true], { account: channelOwner });
    await policy.write.setAttributionMode([channel.address, ATTRIBUTION.SELF, true], { account: channelOwner });
  }

  let requestCounter = 0n;
  function nextClientRequestId(): Address {
    requestCounter += 1n;
    return `0x${(0xa2a0000n + requestCounter).toString(16).padStart(64, "0")}`;
  }

  function payloadFor(slug: string, tagStrings: string[]): ExtendedTagExecutionPayload {
    return {
      inputs: [
        {
          targetURI: `https://ets.xyz/a2a/${slug}`,
          tagStrings,
          recordType: "agent-signal",
          targetDataVersion: 0,
          targetData: "0x",
        },
      ],
    };
  }

  /** Build a request for `tagger` and sign it with `signer`. They differ only in negative cases. */
  async function prepareRequest({
    channel,
    payload,
    signer = agent,
    tagger = agent.account.address,
    attributionModeClaim = ATTRIBUTION.SELF,
    action = APPLY_ACTION,
  }: {
    channel: any;
    payload: ExtendedTagExecutionPayload;
    signer?: any;
    tagger?: Address;
    attributionModeClaim?: number;
    action?: number;
  }) {
    const typed: AuthorizedTagRequest = {
      requestVersion: 1,
      channel: channel.address,
      action,
      attributionModeClaim,
      tagger,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: (taggingFee * 8n).toString(),
      deadline: Number((await publicClient.getBlock()).timestamp + 3600n),
      chainId: await publicClient.getChainId(),
      clientRequestId: nextClientRequestId(),
      policyRevision: (await policy.read.policyRevision([channel.address])).toString(),
    } as AuthorizedTagRequest;
    const requestSignature = await signer.signTypedData({
      account: signer.account,
      ...toAuthorizedTagRequestTypedData(typed),
    });

    return {
      request: {
        ...typed,
        maxTotalFeeWei: BigInt(typed.maxTotalFeeWei),
        deadline: BigInt(typed.deadline),
        chainId: BigInt(typed.chainId),
        policyRevision: BigInt(typed.policyRevision),
      },
      auth: { requestSignature, delegation: emptyDelegation, delegationSignature: "0x" },
    } as const;
  }

  /** Fund the channel well past any single quote, so funding is never why a call reverts. */
  async function fund(channel: any) {
    await channel.write.deposit({ account: channelOwner, value: taggingFee * 16n });
  }

  async function apply(
    channel: any,
    prepared: Awaited<ReturnType<typeof prepareRequest>>,
    payload: ExtendedTagExecutionPayload,
  ) {
    const hash = await channel.write.applyTags([prepared.request, payload, prepared.auth], {
      account: submitter.account,
    });
    return publicClient.waitForTransactionReceipt({ hash });
  }

  async function recordIdFor(channel: any, input: RawInput, tagger: Address = agent.account.address) {
    const targetId = await contracts.ETSTarget.read.computeTargetId([input.targetURI]);
    return contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
      targetId,
      input.recordType,
      channel.address,
      tagger,
    ]);
  }

  it("records an agent-signed request as SELF for the signing tagger, whoever submits it", async () => {
    const payload = payloadFor("identity", ["#AgentSignalAlpha", "#AgentSignalBeta"]);
    const prepared = await prepareRequest({ channel: firstChannel, payload });
    await fund(firstChannel);

    const receipt = await apply(firstChannel, prepared, payload);

    const authorization = parseEventLogs({ abi: policy.abi, logs: receipt.logs }).find(
      (log) => log.eventName === "RequestAuthorized",
    );
    assert.ok(authorization, "RequestAuthorized must make the authorization decision auditable");
    assert.equal(Number((authorization.args as any).attributionMode), ATTRIBUTION.SELF);
    assert.equal(Number((authorization.args as any).fundingMode), FUNDING.SPONSORED);

    const recordId = await recordIdFor(firstChannel, payload.inputs[0]);
    const [tagIds, , , channel, tagger] = await contracts.ETS.read.getTaggingRecordFromId([recordId]);
    assert.equal(tagIds.length, 2);
    assert.equal(channel.toLowerCase(), firstChannel.address.toLowerCase());
    assert.equal(tagger.toLowerCase(), agent.account.address.toLowerCase());
    assert.notEqual(tagger.toLowerCase(), submitter.account.address.toLowerCase());
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([recordId])), ATTRIBUTION.SELF);
  });

  it("rejects a SELF claim signed by anyone other than the tagger", async () => {
    const payload = payloadFor("forged-signer", ["#AgentSignalForged"]);
    const forged = await prepareRequest({ channel: firstChannel, payload, signer: outsider });
    await fund(firstChannel);

    await expectCustomError(() => apply(firstChannel, forged, payload), "SignerNotAuthorized");

    const recordId = await recordIdFor(firstChannel, payload.inputs[0]);
    assert.equal(await contracts.ETS.read.taggingRecordExists([recordId]), false);
  });

  it("binds the signature to the exact payload", async () => {
    const payload = payloadFor("payload-binding", ["#AgentSignalBound"]);
    const tampered: ExtendedTagExecutionPayload = {
      inputs: [{ ...payload.inputs[0], targetURI: "https://ets.xyz/a2a/payload-binding-tampered" }],
    };
    const prepared = await prepareRequest({ channel: firstChannel, payload });
    await fund(firstChannel);

    await expectCustomError(() => apply(firstChannel, prepared, tampered), "InputsHashMismatch");
    assert.equal(
      await contracts.ETS.read.taggingRecordExists([await recordIdFor(firstChannel, tampered.inputs[0])]),
      false,
    );

    // The same request was valid and unconsumed all along: only the tampering was rejected.
    await apply(firstChannel, prepared, payload);
    assert.equal(
      await contracts.ETS.read.taggingRecordExists([await recordIdFor(firstChannel, payload.inputs[0])]),
      true,
    );
  });

  it("conserves fees: the channel pays exactly the quote and ETS holds exactly the protocol fee", async () => {
    const payload = payloadFor("fees", ["#AgentSignalFeeOne", "#AgentSignalFeeTwo", "#AgentSignalFeeThree"]);
    const prepared = await prepareRequest({ channel: firstChannel, payload });
    await fund(firstChannel);

    const quote = await firstChannel.read.quoteAuthorizedRequest([prepared.request, payload]);
    assert.equal(quote.protocolFeeWei, taggingFee * 3n);
    assert.equal(quote.pluginFeeWei, 0n);
    assert.equal(quote.totalFeeWei, quote.protocolFeeWei + quote.pluginFeeWei);

    const treasury = await contracts.ETSAccessControls.read.getPlatformAddress();
    const accruedBefore = await contracts.ETS.read.accrued([treasury]);
    const channelBalanceBefore = await publicClient.getBalance({ address: firstChannel.address });
    const etsBalanceBefore = await publicClient.getBalance({ address: contracts.ETS.address });

    await apply(firstChannel, prepared, payload);

    assert.equal(
      channelBalanceBefore - (await publicClient.getBalance({ address: firstChannel.address })),
      quote.totalFeeWei,
    );
    assert.equal((await contracts.ETS.read.accrued([treasury])) - accruedBefore, quote.protocolFeeWei);
    assert.equal(
      (await publicClient.getBalance({ address: contracts.ETS.address })) - etsBalanceBefore,
      quote.protocolFeeWei,
    );
  });

  it("blocks replay of a consumed request without moving funds", async () => {
    const payload = payloadFor("replay", ["#AgentSignalReplay"]);
    const prepared = await prepareRequest({ channel: firstChannel, payload });
    await fund(firstChannel);
    await apply(firstChannel, prepared, payload);

    await fund(firstChannel);
    const treasury = await contracts.ETSAccessControls.read.getPlatformAddress();
    const channelBalanceBefore = await publicClient.getBalance({ address: firstChannel.address });
    const accruedBefore = await contracts.ETS.read.accrued([treasury]);

    await expectCustomError(
      () =>
        firstChannel.write.applyTags([prepared.request, payload, prepared.auth], {
          account: outsider.account,
        }),
      "RequestHashAlreadyConsumed",
    );

    assert.equal(await publicClient.getBalance({ address: firstChannel.address }), channelBalanceBefore);
    assert.equal(await contracts.ETS.read.accrued([treasury]), accruedBefore);
  });

  it("isolates channels: a request is bound to one channel and spends only that channel's funds", async () => {
    const payload = payloadFor("isolation", ["#AgentSignalIsolated"]);
    const forFirst = await prepareRequest({ channel: firstChannel, payload });
    await fund(firstChannel);
    await fund(secondChannel);

    // A request signed for the first channel cannot be executed through the second.
    await expectCustomError(() => apply(secondChannel, forFirst, payload), "RequestChannelMismatch");

    await apply(firstChannel, forFirst, payload);
    const firstRecordId = await recordIdFor(firstChannel, payload.inputs[0]);
    const firstRecord = await contracts.ETS.read.getTaggingRecordFromId([firstRecordId]);
    const firstBalance = await publicClient.getBalance({ address: firstChannel.address });

    // The same agent tagging the same target through the second channel gets a separate record.
    const forSecond = await prepareRequest({ channel: secondChannel, payload });
    const secondQuote = await secondChannel.read.quoteAuthorizedRequest([forSecond.request, payload]);
    const secondBalance = await publicClient.getBalance({ address: secondChannel.address });
    await apply(secondChannel, forSecond, payload);

    const secondRecordId = await recordIdFor(secondChannel, payload.inputs[0]);
    assert.notEqual(secondRecordId, firstRecordId);
    const secondRecord = await contracts.ETS.read.getTaggingRecordFromId([secondRecordId]);
    assert.equal(secondRecord[3].toLowerCase(), secondChannel.address.toLowerCase());
    assert.equal(
      secondBalance - (await publicClient.getBalance({ address: secondChannel.address })),
      secondQuote.totalFeeWei,
    );
    assert.equal(await publicClient.getBalance({ address: firstChannel.address }), firstBalance);
    assert.deepEqual(await contracts.ETS.read.getTaggingRecordFromId([firstRecordId]), firstRecord);
  });

  it("holds one provenance promise per channel and the provenance floor on replace", async () => {
    const selfPayload = payloadFor("provenance", ["#AgentSignalProven"]);
    await fund(firstChannel);
    await apply(firstChannel, await prepareRequest({ channel: firstChannel, payload: selfPayload }), selfPayload);
    const selfRecordId = await recordIdFor(firstChannel, selfPayload.inputs[0]);

    // Make the submitter a channel signer. The channel still accepts SELF only.
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addSigner([firstChannel.address, submitter.account.address, signerValidUntil], {
      account: channelOwner,
    });

    // A channel signer cannot upgrade its own signature into a SELF claim for the agent.
    const signerClaimsSelf = await prepareRequest({
      channel: firstChannel,
      payload: payloadFor("provenance-signer-self", ["#AgentSignalClaimed"]),
      signer: submitter,
    });
    await expectCustomError(
      () => apply(firstChannel, signerClaimsSelf, payloadFor("provenance-signer-self", ["#AgentSignalClaimed"])),
      "SignatureInvalid",
    );

    // A SELF-only channel rejects an honestly labelled ASSERTED request.
    const assertedPayload = payloadFor("provenance-asserted", ["#AgentSignalAsserted"]);
    const assertedWhileDisabled = await prepareRequest({
      channel: firstChannel,
      payload: assertedPayload,
      signer: submitter,
      attributionModeClaim: ATTRIBUTION.ASSERTED,
    });
    await expectCustomError(
      () => apply(firstChannel, assertedWhileDisabled, assertedPayload),
      "AttributionModeDisabled",
    );

    // Even on a channel that enables ASSERTED, a weaker claim cannot replace a SELF record.
    await policy.write.setAttributionMode([firstChannel.address, ATTRIBUTION.ASSERTED, true], {
      account: channelOwner,
    });
    const weakerReplace = await prepareRequest({
      channel: firstChannel,
      payload: selfPayload,
      signer: submitter,
      attributionModeClaim: ATTRIBUTION.ASSERTED,
      action: REPLACE_ACTION,
    });
    await expectCustomError(
      () => firstChannel.read.quoteAuthorizedRequest([weakerReplace.request, selfPayload]),
      "ProvenanceFloorViolated",
    );
    await expectCustomError(
      () =>
        firstChannel.write.replaceTags([weakerReplace.request, selfPayload, weakerReplace.auth], {
          account: submitter.account,
        }),
      "ProvenanceFloorViolated",
    );
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([selfRecordId])), ATTRIBUTION.SELF);
  });

  it("holds the provenance floor on apply: a weaker claim cannot append to a SELF record", async () => {
    const selfPayload = payloadFor("floor-apply", ["#AgentSignalFloor"]);
    await fund(secondChannel);
    await apply(secondChannel, await prepareRequest({ channel: secondChannel, payload: selfPayload }), selfPayload);
    const selfRecordId = await recordIdFor(secondChannel, selfPayload.inputs[0]);
    const selfRecord = await contracts.ETS.read.getTaggingRecordFromId([selfRecordId]);

    // Open the channel to ASSERTED writes from an authorized signer.
    const signerValidUntil = Number((await publicClient.getBlock()).timestamp + 3600n);
    await policy.write.addSigner([secondChannel.address, submitter.account.address, signerValidUntil], {
      account: channelOwner,
    });
    await policy.write.setAttributionMode([secondChannel.address, ATTRIBUTION.ASSERTED, true], {
      account: channelOwner,
    });

    // The signer asserts more tags onto the agent's SELF record. Both the quote and the write refuse.
    const injectPayload = payloadFor("floor-apply", ["#AgentSignalInjected"]);
    const weakerAppend = await prepareRequest({
      channel: secondChannel,
      payload: injectPayload,
      signer: submitter,
      attributionModeClaim: ATTRIBUTION.ASSERTED,
    });
    await expectCustomError(
      () => secondChannel.read.quoteAuthorizedRequest([weakerAppend.request, injectPayload]),
      "ProvenanceFloorViolated",
    );
    await expectCustomError(() => apply(secondChannel, weakerAppend, injectPayload), "ProvenanceFloorViolated");
    assert.deepEqual(await contracts.ETS.read.getTaggingRecordFromId([selfRecordId]), selfRecord);
    assert.equal(Number(await contracts.ETS.read.getTaggingRecordAttributionMode([selfRecordId])), ATTRIBUTION.SELF);

    // Control: the ASSERTED path itself works on a new target, so the refusal above is the floor.
    const assertedPayload = payloadFor("floor-apply-asserted", ["#AgentSignalAssertedOne"]);
    const asserted = await prepareRequest({
      channel: secondChannel,
      payload: assertedPayload,
      signer: submitter,
      attributionModeClaim: ATTRIBUTION.ASSERTED,
    });
    await apply(secondChannel, asserted, assertedPayload);
    const assertedRecordId = await recordIdFor(secondChannel, assertedPayload.inputs[0]);
    assert.equal(
      Number(await contracts.ETS.read.getTaggingRecordAttributionMode([assertedRecordId])),
      ATTRIBUTION.ASSERTED,
    );

    // Strengthening stays allowed: the agent appends to the ASSERTED record with its own signature.
    const strongerPayload = payloadFor("floor-apply-asserted", ["#AgentSignalAssertedTwo"]);
    await apply(
      secondChannel,
      await prepareRequest({ channel: secondChannel, payload: strongerPayload }),
      strongerPayload,
    );
    const [strengthenedTagIds] = await contracts.ETS.read.getTaggingRecordFromId([assertedRecordId]);
    assert.equal(strengthenedTagIds.length, 2);
  });
});
