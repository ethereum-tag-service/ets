import { Address, BigInt as GraphBigInt, ethereum, log } from "@graphprotocol/graph-ts";
import { User } from "../generated/schema";
import { ONE, ZERO } from "../utils/constants";
import { ensurePlatform } from "./Platform";
import { ensureUser } from "./User";

function hasSponsorActivity(user: User): boolean {
  return (
    !user.tagCreationsSponsored.equals(ZERO) ||
    !user.taggingRecordsGasSponsored.equals(ZERO) ||
    !user.taggingRecordsFeeSponsored.equals(ZERO) ||
    !user.totalTargetDataFeesSponsoredWei.equals(ZERO)
  );
}

function syncSponsorRole(user: User, wasSponsor: boolean, event: ethereum.Event): void {
  user.isSponsor = hasSponsorActivity(user);

  if (user.isSponsor === wasSponsor) {
    return;
  }

  const platform = ensurePlatform(event);
  if (user.isSponsor) {
    platform.sponsorCount = platform.sponsorCount.plus(ONE);
  } else {
    if (platform.sponsorCount.gt(ZERO)) {
      platform.sponsorCount = platform.sponsorCount.minus(ONE);
    } else {
      log.warning("[syncSponsorRole] sponsorCount underflow prevented", []);
    }
  }
  platform.save();
}

export function recordTagCreationSponsor(sponsorAddress: Address, event: ethereum.Event): void {
  const sponsor = ensureUser(sponsorAddress, event);
  const wasSponsor = sponsor.isSponsor;

  sponsor.tagCreationsSponsored = sponsor.tagCreationsSponsored.plus(ONE);
  syncSponsorRole(sponsor, wasSponsor, event);
  sponsor.save();
}

export function recordTaggingGasSponsor(sponsorAddress: Address, event: ethereum.Event): void {
  const sponsor = ensureUser(sponsorAddress, event);
  const wasSponsor = sponsor.isSponsor;

  sponsor.taggingRecordsGasSponsored = sponsor.taggingRecordsGasSponsored.plus(ONE);
  syncSponsorRole(sponsor, wasSponsor, event);
  sponsor.save();
}

/**
 * Operation-level fee sponsorship: counts one fee-sponsored operation when the
 * operation's protocol fee (tagging + target-data) is non-zero and adds its
 * tagging fee. Target-data wei is added once per TargetDataFeeAccrued by
 * applyTargetDataFeeSponsor, so it is not added here.
 */
export function applyTaggingFeeSponsor(
  sponsorAddress: Address,
  taggingFeeWei: GraphBigInt,
  targetDataFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  if (taggingFeeWei.equals(ZERO) && targetDataFeeWei.equals(ZERO)) {
    return;
  }

  const sponsor = ensureUser(sponsorAddress, event);
  const wasSponsor = sponsor.isSponsor;

  sponsor.taggingRecordsFeeSponsored = sponsor.taggingRecordsFeeSponsored.plus(ONE);
  sponsor.totalTaggingFeesSponsoredWei = sponsor.totalTaggingFeesSponsoredWei.plus(taggingFeeWei);
  sponsor.totalProtocolFeesSponsoredWei = sponsor.totalProtocolFeesSponsoredWei.plus(taggingFeeWei);
  syncSponsorRole(sponsor, wasSponsor, event);
  sponsor.save();
}

/** Adds one TargetDataFeeAccrued amount to the payer's sponsor totals. */
export function applyTargetDataFeeSponsor(
  sponsorAddress: Address,
  targetDataFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  if (targetDataFeeWei.equals(ZERO)) {
    return;
  }

  const sponsor = ensureUser(sponsorAddress, event);
  const wasSponsor = sponsor.isSponsor;

  sponsor.totalTargetDataFeesSponsoredWei = sponsor.totalTargetDataFeesSponsoredWei.plus(targetDataFeeWei);
  sponsor.totalProtocolFeesSponsoredWei = sponsor.totalProtocolFeesSponsoredWei.plus(targetDataFeeWei);
  syncSponsorRole(sponsor, wasSponsor, event);
  sponsor.save();
}

export function reverseTaggingFeeSponsor(
  sponsorAddress: Address,
  taggingFeeWei: GraphBigInt,
  event: ethereum.Event,
): void {
  if (taggingFeeWei.equals(ZERO)) {
    return;
  }

  const sponsor = ensureUser(sponsorAddress, event);
  const wasSponsor = sponsor.isSponsor;

  if (sponsor.taggingRecordsFeeSponsored.lt(ONE)) {
    log.warning("[reverseTaggingFeeSponsor] Underflow prevented: taggingRecordsFeeSponsored is {} for {}", [
      sponsor.taggingRecordsFeeSponsored.toString(),
      sponsorAddress.toHexString(),
    ]);
    return;
  }
  if (sponsor.totalTaggingFeesSponsoredWei.lt(taggingFeeWei)) {
    log.warning("[reverseTaggingFeeSponsor] Underflow prevented: totalTaggingFeesSponsoredWei {} < {} for {}", [
      sponsor.totalTaggingFeesSponsoredWei.toString(),
      taggingFeeWei.toString(),
      sponsorAddress.toHexString(),
    ]);
    return;
  }

  sponsor.taggingRecordsFeeSponsored = sponsor.taggingRecordsFeeSponsored.minus(ONE);
  sponsor.totalTaggingFeesSponsoredWei = sponsor.totalTaggingFeesSponsoredWei.minus(taggingFeeWei);
  sponsor.totalProtocolFeesSponsoredWei = sponsor.totalProtocolFeesSponsoredWei.minus(taggingFeeWei);
  syncSponsorRole(sponsor, wasSponsor, event);
  sponsor.save();
}
