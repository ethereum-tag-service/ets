import type { ChannelApiSignerKind } from "../config/index.js";
import type { ChannelApiSignerIdentity } from "../config/signers.js";

export type SubmitterSignerErrorCode = "misconfigured" | "timeout" | "unavailable";

export class SubmitterSignerError extends Error {
  readonly code: SubmitterSignerErrorCode;
  readonly identity: ChannelApiSignerIdentity;
  readonly kind: ChannelApiSignerKind;

  constructor(
    code: SubmitterSignerErrorCode,
    identity: ChannelApiSignerIdentity,
    kind: ChannelApiSignerKind,
    message: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "SubmitterSignerError";
    this.code = code;
    this.identity = identity;
    this.kind = kind;
  }
}

export function createSubmitterSignerError(
  code: SubmitterSignerErrorCode,
  identity: ChannelApiSignerIdentity,
  kind: ChannelApiSignerKind,
  detail: string,
  cause?: unknown,
): SubmitterSignerError {
  return new SubmitterSignerError(code, identity, kind, `${identity} ${kind} signer ${detail}`, cause);
}

export function getSubmitterSignerErrorCode(error: unknown): SubmitterSignerErrorCode {
  if (error instanceof SubmitterSignerError) {
    return error.code;
  }

  return "unavailable";
}

export function getSafeSubmitterSignerMessage(
  error: unknown,
  identity: ChannelApiSignerIdentity,
  kind: ChannelApiSignerKind,
): string {
  if (error instanceof SubmitterSignerError) {
    return error.message;
  }

  return `${identity} ${kind} signer is unavailable`;
}
