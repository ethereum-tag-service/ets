import { Address, BigInt as GraphBigInt, log } from "@graphprotocol/graph-ts";
import { ensureRelease } from "../entities/Release";
import { ETS } from "../generated/ETS/ETS";
import { ETSToken } from "../generated/ETSToken/ETSToken";
import { GlobalSettings } from "../generated/schema";
import { ZERO } from "../utils/helpers";

export function ensureGlobalSettings(): GlobalSettings {
  let settings = GlobalSettings.load("globalSettings");

  if (settings === null) {
    settings = new GlobalSettings("globalSettings");
    // Tags
    settings.tagMinStringLength = ZERO;
    settings.tagMaxStringLength = ZERO;

    // Tagging - 100% of fees go to platform treasury (MVP)
    settings.taggingFee = ZERO;
    // Set by TargetDataFeeSet (emitted from ETS initialize). Revenue reads
    // TargetDataFeeAccrued amounts directly, so nothing derives from it.
    settings.targetDataFee = ZERO;

    settings.save();
  }

  // Lazy initialization: fetch from contracts if still ZERO
  // This handles Anvil forks that miss the setting events
  if (settings.taggingFee.equals(ZERO)) {
    const release = ensureRelease();

    // Bind to ETS contract for tagging fee
    const etsContract = ETS.bind(Address.fromString(release.ets));

    // Try to get tagging fee
    // Note: These calls may revert during historical sync if contract was upgraded.
    // Fallbacks are expected behavior, not errors.
    const taggingFeeCall = etsContract.try_taggingFee();
    if (taggingFeeCall.reverted) {
      log.debug("taggingFee call reverted - using fallback value 0.001 ETH", []);
      settings.taggingFee = GraphBigInt.fromString("1000000000000000"); // 0.001 ETH
    } else {
      settings.taggingFee = taggingFeeCall.value;
    }

    // Bind to ETSToken contract for tag length constraints
    const tokenContract = ETSToken.bind(Address.fromString(release.etsToken));

    // Try to get min tag length
    const minLengthCall = tokenContract.try_tagMinStringLength();
    if (minLengthCall.reverted) {
      log.debug("tagMinStringLength call reverted - using fallback value 2", []);
      settings.tagMinStringLength = GraphBigInt.fromI32(2);
    } else {
      settings.tagMinStringLength = minLengthCall.value;
    }

    // Try to get max tag length
    const maxLengthCall = tokenContract.try_tagMaxStringLength();
    if (maxLengthCall.reverted) {
      log.debug("tagMaxStringLength call reverted - using fallback value 32", []);
      settings.tagMaxStringLength = GraphBigInt.fromI32(32);
    } else {
      settings.tagMaxStringLength = maxLengthCall.value;
    }

    settings.save();
  }

  return settings as GlobalSettings;
}
