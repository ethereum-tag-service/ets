export type AccountSource = "hardhat-defaults" | "private-keys";

export interface DeploymentProfile {
  label: string;
  accountSource: AccountSource;
  keyEnvVars?: {
    deployer: string;
    platform: string;
  };
}

const PRIVATE_KEY_ENV_VARS = {
  deployer: "ETS_DEPLOYER_KEY",
  platform: "ETS_PLATFORM_KEY",
} as const;

export const DEPLOYMENT_PROFILES = {
  hardhat: {
    label: "Hardhat Defaults",
    accountSource: "hardhat-defaults",
  },
  local: {
    label: "Local Development",
    accountSource: "private-keys",
    keyEnvVars: PRIVATE_KEY_ENV_VARS,
  },
  staging: {
    label: "Staging",
    accountSource: "private-keys",
    keyEnvVars: PRIVATE_KEY_ENV_VARS,
  },
  production: {
    label: "Production",
    accountSource: "private-keys",
    keyEnvVars: PRIVATE_KEY_ENV_VARS,
  },
} as const satisfies Record<string, DeploymentProfile>;

export type DeploymentProfileName = keyof typeof DEPLOYMENT_PROFILES;
