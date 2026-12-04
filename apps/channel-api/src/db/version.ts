export const CHANNEL_API_SCHEMA_NAME = "channel_api";
export const CHANNEL_API_SCHEMA_VERSION = 1;
export const CHANNEL_API_MIN_SCHEMA_VERSION = CHANNEL_API_SCHEMA_VERSION;

export function isChannelApiSchemaVersionSatisfied(
  currentVersion: number,
  minimumVersion = CHANNEL_API_MIN_SCHEMA_VERSION,
): boolean {
  return currentVersion >= minimumVersion;
}

export class ChannelApiSchemaVersionError extends Error {
  constructor(
    readonly minimumVersion: number,
    readonly currentVersion: number | null,
  ) {
    super(
      currentVersion === null
        ? `Channel API schema version is missing; required >= ${minimumVersion}`
        : `Channel API schema version ${currentVersion} is below required minimum ${minimumVersion}`,
    );
    this.name = "ChannelApiSchemaVersionError";
  }
}
